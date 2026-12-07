// procedural_material.js
// 通用噪波 shader：1:1 复现 Blender 程序化材质
// 节点链: TEX_COORD(Object) -> Vector Math(MULTIPLY) -> TEX_NOISE(FBM 3D) -> Color Ramp -> BaseColor
// 每个材质只需 3 个参数: vect_multiply(方向/密度), ramp(2色标), roughness
//
// 第六轮（2026-12-06）新增木纹分支（param.wood）：
//   旧版对 5 个木纹材质也用各向同性 FBM，渲出来是碎噪点/迷彩斑（柜门像软木、
//   地板像橙色塑料印刷品）。木纹分支改为「沿纹理方向的长纤维 + 生长轮环带 +
//   细毛孔」结构，频率与方向全部以米为单位显式给出，并带：
//     · 逐板色差（地板按板条网格哈希，其余按对象原点哈希）
//     · 板端接缝压暗（仅地板）
//     · 纹理沟槽微凹凸 + 粗糙度随沟槽调制
//     · 按环带频率做屏幕空间抗走样（沿用第三轮的像素足迹纪律）
//   非木纹材质（石材/瓷砖/墙面/织物）走原 FBM 分支，行为不变。

import * as THREE from 'three';

// FBM 3D 噪波（复现 Blender Perlin FBM，detail=3，normalize）
const NOISE_GLSL = /* glsl */`
  // --- hash / noise ---
  vec3 mod289(vec3 x){ return x - floor(x * (1.0/289.0)) * 289.0; }
  vec4 mod289(vec4 x){ return x - floor(x * (1.0/289.0)) * 289.0; }
  vec4 permute(vec4 x){ return mod289(((x*34.0)+1.0)*x); }
  vec4 taylorInvSqrt(vec4 r){ return 1.79284291400159 - 0.85373472095314 * r; }

  float snoise(vec3 v){
    const vec2 C = vec2(1.0/6.0, 1.0/3.0);
    const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);

    vec3 i  = floor(v + dot(v, C.yyy));
    vec3 x0 = v - i + dot(i, C.xxx);

    vec3 g = step(x0.yzx, x0.xyz);
    vec3 l = 1.0 - g;
    vec3 i1 = min(g.xyz, l.zxy);
    vec3 i2 = max(g.xyz, l.zxy);

    vec3 x1 = x0 - i1 + C.xxx;
    vec3 x2 = x0 - i2 + C.yyy;
    vec3 x3 = x0 - D.yyy;

    i = mod289(i);
    vec4 p = permute(permute(permute(
              i.z + vec4(0.0, i1.z, i2.z, 1.0))
            + i.y + vec4(0.0, i1.y, i2.y, 1.0))
            + i.x + vec4(0.0, i1.x, i2.x, 1.0));

    float n_ = 0.142857142857;
    vec3 ns = n_ * D.wyz - D.xzx;

    vec4 j = p - 49.0 * floor(p * ns.z * ns.z);

    vec4 x_ = floor(j * ns.z);
    vec4 y_ = floor(j - 7.0 * x_);

    vec4 x = x_ * ns.x + ns.yyyy;
    vec4 y = y_ * ns.x + ns.yyyy;
    vec4 h = 1.0 - abs(x) - abs(y);

    vec4 b0 = vec4(x.xy, y.xy);
    vec4 b1 = vec4(x.zw, y.zw);

    vec4 s0 = floor(b0)*2.0 + 1.0;
    vec4 s1 = floor(b1)*2.0 + 1.0;
    vec4 sh = -step(h, vec4(0.0));

    vec4 a0 = b0.xzyw + s0.xzyw*sh.xxyy;
    vec4 a1 = b1.xzyw + s1.xzyw*sh.zzww;

    vec3 p0 = vec3(a0.xy, h.x);
    vec3 p1 = vec3(a0.zw, h.y);
    vec3 p2 = vec3(a1.xy, h.z);
    vec3 p3 = vec3(a1.zw, h.w);

    vec4 norm = taylorInvSqrt(vec4(dot(p0,p0), dot(p1,p1), dot(p2,p2), dot(p3,p3)));
    p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;

    vec4 m = max(0.6 - vec4(dot(x0,x0), dot(x1,x1), dot(x2,x2), dot(x3,x3)), 0.0);
    m = m * m;
    return 42.0 * dot(m*m, vec4(dot(p0,x0), dot(p1,x1), dot(p2,x2), dot(p3,x3)));
  }

  // FBM (detail=3, lacunarity=2.0, gain=0.5)
  float fbm(vec3 p){
    float sum = 0.0;
    float amp = 0.5;
    float freq = 1.0;
    for(int i=0;i<3;i++){
      sum += amp * snoise(p * freq);
      freq *= 2.0;
      amp *= 0.5;
    }
    // normalize: Blender normalize=True 把 FBM 归一到约 0..1
    return sum * 0.7 + 0.5;
  }
`;

const VERT = /* glsl */`
  varying vec3 vObjPos;      // object space，用于噪波采样（对应 Blender Object 坐标）
  varying vec3 vWorldPos;    // world space，用于光照
  varying vec3 vWorldNormal; // world space 法线
  varying vec3 vViewPos;     // view space，用于点光衰减
  varying vec3 vOrigin;      // 对象原点（world），用于逐对象/逐板哈希
  void main(){
    vObjPos = position;
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    vOrigin = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    vec4 mvPos = viewMatrix * worldPos;
    vViewPos = mvPos.xyz;
    gl_Position = projectionMatrix * mvPos;
  }
`;

// ── 木纹分支 ─────────────────────────────────────────────────────────
// 输入全部为 object space（米）。坐标先乘节点世界缩放换成米制，
// 再按 uGrainDir 重排成 (沿纹, 横纹1, 横纹2)。
// 结构三层：
//   1) 长纤维：横向高频 × 沿纹低频的 FBM —— 顺纹拉长的丝缕
//   2) 生长轮：横向坐标 × ring_freq + 沿纹慢漂移 → 宽窄不一的环带，
//      带幂函数 sharpen，暗线细、亮区宽（真实锯材板面观感）
//   3) 毛孔：各向同性细 FBM，只做 ±3% 的明度颗粒
// 环带/纤维频率超过像素足迹时按 aa 淡出到均值（mip 式收敛），
// 与第三轮织物抗走样同一纪律：世界空间周期 ≥6cm 的细节才允许近景保留。
const WOOD_GLSL = /* glsl */`
  uniform vec3 uGrainDir;      // 纹理方向（object space 单位轴）
  uniform vec3 uNodeScale;     // 节点世界缩放（object→米）
  uniform vec3 uPlank;         // 地板板条网格 (长, 0, 宽)；非地板为 0
  uniform float uPlankEnable;  // 1=地板（逐板色差+端缝），0=其它
  uniform float uRingFreq;     // 生长轮频率（周/米，横向）
  uniform float uFiberFreq;    // 纤维横向频率（周/米）
  uniform float uFiberAlong;   // 纤维沿纹频率（周/米，远小于横向）
  uniform float uVarAmount;    // 逐板/逐对象色差幅度

  float whash(vec2 p){
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  // 返回 vec4(albedo, 沟槽高度0..1)；roughOut 输出随沟槽调制的粗糙度
  vec4 woodShade(vec3 objP, vec3 origin, float footprint, out float roughOut){
    vec3 pm = objP * uNodeScale;              // object → 米
    // 按纹理方向重排：g.x 沿纹，g.y/g.z 横向
    vec3 g;
    vec3 ad = abs(uGrainDir);
    if (ad.x >= ad.y && ad.x >= ad.z)      g = vec3(pm.x, pm.y, pm.z);
    else if (ad.y >= ad.x && ad.y >= ad.z) g = vec3(pm.y, pm.x, pm.z);
    else                                   g = vec3(pm.z, pm.x, pm.y);

    // ── 逐板/逐对象色差 ──
    // 地板：板条中心 = 节点原点（局部盒对称），按网格索引哈希；
    // 其它：按对象原点哈希，同一块板各面色调一致。
    vec2 cell = (uPlankEnable > 0.5)
      ? floor(origin.xz / uPlank.xz + 0.5)
      : floor(origin.xz * 7.31 + origin.y * 3.17);
    float h1 = whash(cell);
    float h2 = whash(cell + 19.7);
    float tint = 1.0 + (h1 - 0.5) * 2.0 * uVarAmount;

    // ── 抗走样：以环带频率为基准的像素足迹 ──
    float fp = footprint * uRingFreq;
    float aa = 1.0 - smoothstep(0.35, 1.6, fp);

    // ── 生长轮环带 ──
    // 横向坐标驱动环带；沿纹慢漂移让纹路略呈山形/波纹，
    // 再加一层低频噪波扰动环带相位 → 环距宽窄不一（真实锯材不会等距）。
    float drift = snoise(vec3(g.x * 0.9, g.y * 0.35, h2 * 37.0)) * 0.9;
    float warp = snoise(vec3(g.y * 1.7, g.x * 0.22, h1 * 53.0)) * 1.4;
    float band = g.y * uRingFreq + drift + warp + h2 * 61.0;
    float ring = 0.5 + 0.5 * sin(band * 6.2831853);
    ring = pow(ring, 4.0);                    // 暗线细而稀疏、亮区宽
    ring = mix(0.30, ring, aa);

    // ── 长纤维（主导）──
    // 横向中高频 × 沿纹极低频 → 顺纹丝缕；两层叠加出粗细纤维层次。
    float fib = fbm(vec3(g.y * uFiberFreq, g.z * uFiberFreq * 0.8,
                         g.x * uFiberAlong + h1 * 23.0));
    float fib2 = snoise(vec3(g.y * uFiberFreq * 2.3, g.z * uFiberFreq * 1.9,
                             g.x * uFiberAlong * 2.0 + h2 * 41.0)) * 0.5 + 0.5;
    fib = fib * 0.72 + fib2 * 0.28;
    fib = mix(0.5, fib, aa);

    // ── 毛孔颗粒（高频，走样区直接收敛）──
    float pore = snoise(vec3(g.x * 55.0, g.y * 260.0, g.z * 260.0));
    float aaPore = 1.0 - smoothstep(0.35, 1.6, footprint * 260.0);
    pore *= aaPore;

    // 纤维为主、环带点缀：t 偏向亮区，暗纹只占少数
    float t = clamp(0.15 + 0.70 * fib + 0.30 * ring, 0.0, 1.0);
    vec3 albedo = mix(uColorA, uColorB, t) * tint;
    albedo *= 1.0 + pore * 0.03;

    // ── 地板端缝压暗 ──
    // 板条局部 x ∈ [-L/2, L/2]；端头 6mm 内渐暗，模拟拼接缝阴影。
    if (uPlankEnable > 0.5) {
      float ex = abs(objP.x * uNodeScale.x) / max(uPlank.x * 0.5, 1e-4);
      float seam = smoothstep(0.90, 0.995, ex);
      albedo *= 1.0 - seam * 0.38;
    }

    // 沟槽高度：环带暗线即沟槽；粗糙度在沟槽处略升（哑光漆面感）
    float groove = (1.0 - ring) * aa;
    roughOut = clamp(uRoughness + groove * 0.10 - pore * 0.02, 0.05, 1.0);
    return vec4(albedo, groove);
  }
`;

// 片段着色器：噪波 -> color ramp -> baseColor -> 场景真实光照 -> 色调映射 -> 输出色彩空间
//
// 修复要点（相对旧版）：
//  1) 旧版 gl_FragColor 直接写线性色，未接 tonemapping_fragment / colorspace_fragment，
//     导致程序化材质与 PBR 材质走两条不同的输出管线，整体发灰发亮。
//  2) 旧版自造一盏固定方向光 (0.4,0.8,0.6)，与场景 HemisphereLight / DirectionalLight /
//     15 盏 glTF 点光完全脱节，关灯不变暗、灯下不亮。现改为 lights:true + lights_pars_begin，
//     直接消费 renderer 的真实光照状态。
//  3) 旧版 side=FrontSide，而 GLB 中这 13 个材质均为 doubleSided:true，背面被剔除/发黑。
function buildFrag(wood) {
  return /* glsl */`
    uniform vec3 uMult;          // Vector Math MULTIPLY 的乘数（FBM 分支）
    uniform vec3 uColorA;        // ramp 色标 0（已转线性工作空间）
    uniform vec3 uColorB;        // ramp 色标 1（已转线性工作空间）
    uniform float uRampA;        // ramp 位置 0
    uniform float uRampB;        // ramp 位置 1
    uniform float uRoughness;
    varying vec3 vObjPos;
    varying vec3 vWorldPos;
    varying vec3 vWorldNormal;
    varying vec3 vViewPos;
    varying vec3 vOrigin;

    // common 提供 IncidentLight 结构体、pow2/pow4/saturate、inverseTransformDirection，
    // lights_pars_begin 依赖它们，顺序不可颠倒。
    #include <common>
    #include <lights_pars_begin>

    ${NOISE_GLSL}
    ${wood ? WOOD_GLSL : ''}

    // Blinn-Phong 高光近似：roughness 越高光斑越散、越弱
    vec3 specLobe(vec3 N, vec3 V, vec3 L, vec3 lightColor, float rough){
      vec3 H = normalize(V + L);
      float shininess = mix(96.0, 3.0, rough);
      float s = pow(max(dot(N, H), 0.0), shininess);
      // 能量归一，避免粗糙面出现塑料感高光
      float norm = (shininess + 8.0) / (8.0 * PI);
      float fres = 0.04 + 0.96 * pow(1.0 - max(dot(V, H), 0.0), 5.0);
      return lightColor * s * norm * fres * (1.0 - rough) * 0.25;
    }

    void main(){
      vec3 p = vObjPos * uMult;

      // ── 屏幕空间抗走样（mip 式频率钳制）────────────────────────────
      // 材质参数 vect_multiply = 360，即噪波在物体空间的世界周期约 1/360 m ≈ 2.8mm。
      // 1080p / 70° FOV 下，2m 外一个像素已覆盖约 2.4mm —— 噪波周期低于像素足迹，
      // 必然走样：窗帘/毛巾渲成一束竖条纹，地毯渲成满屏噪点。
      // 这不是几何问题，是采样问题；正确解法是按像素足迹把超出奈奎斯特频率的
      // 细节淡出到 ramp 中值（等价于纹理 mip 收敛到平均色），近处仍保留全部织纹。
      vec3 dpdx = dFdx(vObjPos);
      vec3 dpdy = dFdy(vObjPos);
      // 像素在物体空间覆盖的最大边长（米制前的 object 单位）
      float footprintObj = max(length(dpdx), length(dpdy));

      vec3 albedo;
      float rough = uRoughness;
      float groove = 0.0;

      ${wood ? /* glsl */`
      // 木纹分支：足迹换算到米制（乘节点缩放的最大分量，保守估计）
      float footprint = footprintObj * max(max(uNodeScale.x, uNodeScale.y), uNodeScale.z);
      vec4 w = woodShade(vObjPos, vOrigin, footprint, rough);
      albedo = w.rgb;
      groove = w.a;
      ` : /* glsl */`
      float footprint = max(length(dFdx(p)), length(dFdy(p)));
      float aa = 1.0 - smoothstep(0.35, 1.6, footprint);
      float n = fbm(p);
      float t = smoothstep(uRampA, uRampB, n);
      // 走样区收敛到 ramp 中点（两色标的平均），保持材质固有色不偏
      t = mix(0.5, t, aa);
      albedo = mix(uColorA, uColorB, t);
      `}

      // 双面渲染：背面翻转法线，避免内壁发黑
      vec3 N = normalize(vWorldNormal);
      if (!gl_FrontFacing) N = -N;

      // 木纹沟槽的「微凹凸」用粗糙度调制表达（woodShade 已写入 rough）：
      // 暗线沟槽处略哑光、亮区略亮，配合随 rough 变化的高光瓣，
      // 得到漆面木纹的细微起伏感；不做切空间法线扰动，避免掠射角伪影。

      vec3 V = normalize(cameraPosition - vWorldPos);
      // lights_pars_begin 中的点光/半球光坐标位于 view space
      vec3 Nv = normalize((viewMatrix * vec4(N, 0.0)).xyz);
      vec3 Pv = vViewPos;

      vec3 diffuse = vec3(0.0);
      vec3 specular = vec3(0.0);

      // 环境光
      diffuse += getAmbientLightIrradiance(ambientLightColor);

      // 半球光（view space 法线）
      #if NUM_HEMI_LIGHTS > 0
        for (int i = 0; i < NUM_HEMI_LIGHTS; i++) {
          diffuse += getHemisphereLightIrradiance(hemisphereLights[i], Nv);
        }
      #endif

      // 方向光（directionalLights[i].direction 已是 view space）
      #if NUM_DIR_LIGHTS > 0
        for (int i = 0; i < NUM_DIR_LIGHTS; i++) {
          IncidentLight dl;
          getDirectionalLightInfo(directionalLights[i], dl);
          if (dl.visible) {
            vec3 Lw = normalize((vec4(dl.direction, 0.0) * viewMatrix).xyz);
            float ndl = max(dot(N, Lw), 0.0);
            diffuse += dl.color * ndl;
            specular += specLobe(N, V, Lw, dl.color, rough) * ndl;
          }
        }
      #endif

      // 点光（glTF KHR_lights_punctual，view space 位置，物理平方衰减）
      #if NUM_POINT_LIGHTS > 0
        for (int i = 0; i < NUM_POINT_LIGHTS; i++) {
          IncidentLight pl;
          getPointLightInfo(pointLights[i], Pv, pl);
          if (pl.visible) {
            vec3 Lw = normalize((vec4(pl.direction, 0.0) * viewMatrix).xyz);
            float ndl = max(dot(N, Lw), 0.0);
            diffuse += pl.color * ndl;
            specular += specLobe(N, V, Lw, pl.color, rough) * ndl;
          }
        }
      #endif

      vec3 col = albedo * diffuse * RECIPROCAL_PI + specular;

      gl_FragColor = vec4(col, 1.0);

      // 与 MeshStandardMaterial 完全一致的后处理链
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  `;
}

// 创建某材质的 shader 材质
export function createProceduralMaterial(param) {
  // material_params.json 里的 ramp 色标是 Blender 面板上的 sRGB 显示值。
  // new THREE.Color(r,g,b) 走 setRGB 默认按「工作空间(线性)」解释，不做转换，
  // 会把 sRGB 数值当线性用 → 整体偏亮偏灰。必须显式声明源空间为 sRGB。
  const srgb = (c) => new THREE.Color().setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace);
  const wood = !!param.wood;
  const extra = {};
  if (wood) {
    const w = param.wood;
    extra.uGrainDir = { value: new THREE.Vector3(...(w.grain_dir || [1, 0, 0])) };
    extra.uNodeScale = { value: new THREE.Vector3(1, 1, 1) }; // 由 index.html 逐对象写入
    extra.uPlank = { value: new THREE.Vector3(...(w.plank || [0, 0, 0])) };
    extra.uPlankEnable = { value: w.plank ? 1 : 0 };
    extra.uRingFreq = { value: w.ring_freq != null ? w.ring_freq : 9.0 };
    extra.uFiberFreq = { value: w.fiber_freq != null ? w.fiber_freq : 26.0 };
    extra.uFiberAlong = { value: w.fiber_along != null ? w.fiber_along : 1.6 };
    extra.uVarAmount = { value: w.var_amount != null ? w.var_amount : 0.10 };
  }
  const uniforms = THREE.UniformsUtils.merge([
    THREE.UniformsLib.lights,
    {
      uMult: { value: new THREE.Vector3(...param.vect_multiply) },
      uColorA: { value: srgb(param.ramp[0][1]) },
      uColorB: { value: srgb(param.ramp[1][1]) },
      uRampA: { value: param.ramp[0][0] },
      uRampB: { value: param.ramp[1][0] },
      uRoughness: { value: param.roughness || 0.5 },
    },
    extra,
  ]);
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: VERT,
    fragmentShader: buildFrag(wood),
    // GLB 中这 13 个材质均标注 doubleSided:true
    side: THREE.DoubleSide,
    lights: true,   // 让 renderer 把真实光照状态注入 uniforms
  });
  mat.userData.isProcedural = true;
  mat.userData.isWood = wood;
  return mat;
}
