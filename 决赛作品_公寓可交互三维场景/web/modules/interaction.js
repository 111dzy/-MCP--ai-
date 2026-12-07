// interaction.js
// 规格驱动的交互状态机：32 实体 / 170 动作 / 168 唯一节点，含 gate 门控条件
// 数据源：interaction_actions.json（LH_15808 交互规格 v3 的落盘产物，唯一数据源）
//
// ── 坐标系约定（关键）──────────────────────────────────────────────
// GLB 已烘焙为 Y-up，glTF 坐标 == three 世界坐标，地面 y = -1.4825。
// 但 interaction_actions.json 里的 axis / pivot 是 Blender Z-up 语义残留：
//   · pivot 的第 2 分量是「离地高度」，第 3 分量是 -worldZ
//   · axis 需按 (x, y, z)_blender -> (x, -z, y)_three 转换
// 且部分轴即便转换后仍与真实铰链朝向不符（例如门把手写成竖直轴）。
// 因此本模块对每个节点给出「已按 GLB 实际几何核定」的局部旋转轴 / 平移轴，
// 规格值仅作为兜底。所有旋转均绕节点自身原点（GLB 已把铰链建成空枢轴父节点），
// 并保留节点基础四元数，不再使用会抹掉基础旋转的 rotation.set(0,0,0)。

import * as THREE from 'three';

// GLTFLoader 会用 PropertyBinding.sanitizeNodeName 归一化节点名：
//   空白 -> '_'，然后删除保留字符 [ ] . : /
const RESERVED_RE = /[\[\]\.:\/]/g;
export function sanitizeNodeName(name) {
  return String(name).replace(/\s/g, '_').replace(RESERVED_RE, '');
}

export function buildActionIndex(actions) {
  const index = new Map();
  for (const a of actions) {
    if (!a.node) continue;
    const key = sanitizeNodeName(a.node);
    if (!index.has(key)) index.set(key, []);
    index.get(key).push(a);
  }
  return index;
}

export function findNodeByName(root, name) {
  const key = sanitizeNodeName(name);
  let found = null;
  root.traverse(o => {
    if (sanitizeNodeName(o.name) === key) found = o;
  });
  return found;
}

// ── 已核定的运动学表 ────────────────────────────────────────────────
// rot: 绕节点自身原点的局部旋转轴（three 坐标）
// trans: 局部平移轴（three 坐标）
const KIN = {
  // 门扇：GLB 中 *_hinge 空枢轴已位于铰链线上，局部 Y 即世界竖直轴
  DOOR_BATH_hinge:        { rot: [0, 1, 0] },
  DOOR_BED_NORTH_hinge:   { rot: [0, 1, 0] },
  DOOR_OFFICE_hinge:      { rot: [0, 1, 0] },
  DOOR_BED_EAST_hinge:    { rot: [0, 1, 0] },
  DOOR_ENTRY_hinge:       { rot: [0, 1, 0] },
  // 高模卧室门枢轴（见下方 REDIRECT）
  LH15808__obj_0003_door_leaf_axis_01:      { rot: [0, 1, 0] },
  LH15808__gpt_s0_01_door_swing_axis_01:    { rot: [0, 1, 0] },
  // 门把手：绕水平 spindle 轴下压。枢轴局部 X 沿门宽方向
  DOOR_BATH_lever:        { rot: [1, 0, 0] },
  DOOR_BATH_lever001:     { rot: [1, 0, 0] },
  DOOR_BED_NORTH_lever:   { rot: [1, 0, 0] },
  DOOR_BED_NORTH_lever001:{ rot: [1, 0, 0] },
  DOOR_OFFICE_lever:      { rot: [1, 0, 0] },
  DOOR_OFFICE_lever001:   { rot: [1, 0, 0] },
  DOOR_BED_EAST_lever:    { rot: [1, 0, 0] },
  DOOR_BED_EAST_lever001: { rot: [1, 0, 0] },
  DOOR_ENTRY_lever:       { rot: [1, 0, 0] },
  DOOR_ENTRY_lever001:    { rot: [1, 0, 0] },
  LH15808__obj_0003_lever_axis_01:          { rot: [0, 1, 0] },
  LH15808__gpt_s0_01_press_lever_axis_01:   { rot: [0, 1, 0] },
  // 反锁钮：同样绕水平 spindle
  DOOR_BATH_thumb:        { rot: [1, 0, 0] },
  DOOR_BATH_thumb001:     { rot: [1, 0, 0] },
  DOOR_BED_NORTH_thumb:   { rot: [1, 0, 0] },
  DOOR_BED_NORTH_thumb001:{ rot: [1, 0, 0] },
  DOOR_OFFICE_thumb:      { rot: [1, 0, 0] },
  DOOR_OFFICE_thumb001:   { rot: [1, 0, 0] },
  DOOR_BED_EAST_thumb:    { rot: [1, 0, 0] },
  DOOR_BED_EAST_thumb001: { rot: [1, 0, 0] },
  DOOR_ENTRY_thumb:       { rot: [1, 0, 0] },
  DOOR_ENTRY_thumb001:    { rot: [1, 0, 0] },
  LH15808__obj_0003_privacy_turn_axis_01:       { rot: [0, 1, 0] },
  LH15808__gpt_s0_01_turn_privacy_lock_axis_01: { rot: [0, 1, 0] },
  // 斜舌 / 门闩：沿门宽方向伸缩（枢轴局部 X）
  DOOR_BATH_latch:        { trans: [1, 0, 0] },
  DOOR_BATH_bolt:         { trans: [1, 0, 0] },
  DOOR_BED_NORTH_latch:   { trans: [1, 0, 0] },
  DOOR_BED_NORTH_bolt:    { trans: [1, 0, 0] },
  DOOR_OFFICE_latch:      { trans: [1, 0, 0] },
  DOOR_OFFICE_bolt:       { trans: [1, 0, 0] },
  DOOR_BED_EAST_latch:    { trans: [1, 0, 0] },
  DOOR_BED_EAST_bolt:     { trans: [1, 0, 0] },
  DOOR_ENTRY_latch:       { trans: [1, 0, 0] },
  DOOR_ENTRY_bolt:        { trans: [1, 0, 0] },
  // 柜门：枢轴在门边，局部 Y 竖直
  CAB_BATH_leaf_1: { rot: [0, 1, 0] }, CAB_BATH_leaf_2: { rot: [0, 1, 0] },
  CAB_HALL_leaf_1: { rot: [0, 1, 0] }, CAB_HALL_leaf_2: { rot: [0, 1, 0] },
  CAB_K_COOK_leaf_1: { rot: [0, 1, 0] }, CAB_K_COOK_leaf_2: { rot: [0, 1, 0] },
  CAB_K_SINK_leaf_1: { rot: [0, 1, 0] }, CAB_K_SINK_leaf_2: { rot: [0, 1, 0] },
  CAB_K_MICRO_leaf_1: { rot: [0, 1, 0] }, CAB_K_MICRO_leaf_2: { rot: [0, 1, 0] },
  CAB_UPPER_01_leaf_1: { rot: [0, 1, 0] }, CAB_UPPER_01_leaf_2: { rot: [0, 1, 0] },
  CAB_UPPER_02_leaf_1: { rot: [0, 1, 0] }, CAB_UPPER_02_leaf_2: { rot: [0, 1, 0] },
  Fridge_freezer_hinge: { rot: [0, 1, 0] },
  Fridge_refrigerator_hinge: { rot: [0, 1, 0] },
  Microwave_door_hinge: { rot: [0, 1, 0] },
  Shower_door_hinge: { rot: [0, 1, 0] },
  // 抽屉：朝房间侧（+Z）拉出，规格 -420mm 取反为 +0.42m
  CAB_K_DRAWERS_drawer_01: { trans: [0, 0, 1], sign: -1 },
  CAB_K_DRAWERS_drawer_02: { trans: [0, 0, 1], sign: -1 },
  CAB_K_DRAWERS_drawer_03: { trans: [0, 0, 1], sign: -1 },
  // 龙头把手：绕自身 X 抬起出水；第二条「冷热转向」绕 Y
  Sink_mixer_lever: { rot: [1, 0, 0], rot2: [0, 1, 0] },
  'Vanity_mixer_lever': { rot: [1, 0, 0], rot2: [0, 1, 0] },
  Shower_mixer: { rot: [1, 0, 0] },
  // 马桶盖 / 坐圈：枢轴在后缘，绕局部 X 掀起
  WC_lid_hinge: { rot: [1, 0, 0] },
  WC_seat_hinge: { rot: [1, 0, 0] },
  WC_flush_button: { trans: [0, -1, 0] },
  // 旋钮 / 转盘 / 叶轮：盘面法线为局部 Y
  MW_power_knob: { rot: [0, 1, 0] },
  MW_turntable: { rot: [0, 1, 0] },
  Hood_fan_rotor: { rot: [0, 1, 0] },
  // 空调导风板：高模 axis 节点局部 Y 即叶片长向
  LH15808__gpt_s0_00_swing_vane_axis_01: { rot: [0, 1, 0] },
  LH15808__gpt_s0_00_lower_vane_axis_01: { rot: [0, 1, 0] },
  AC_louver: { rot: [1, 0, 0] },
  // 墙面翘板：绕水平 X 微倾
  Switch_rocker_bedroom: { rot: [1, 0, 0] },
  Switch_rocker_toilet: { rot: [1, 0, 0] },
  LH15808__obj_0001_bedroom_bearing_axis_01: { rot: [1, 0, 0] },
  LH15808__obj_0001_toilet_bearing_axis_01: { rot: [1, 0, 0] },
  // 显示器升降 / 插头拔出 / 瓶盖
  Monitor_height: { trans: [0, 1, 0] },
  Bed_lamp_plug: { trans: [0, 0, -1] },
  LH15808__reading_light_flex_reading_light_flex_plug_axis_01: { trans: [0, 0, -1] },
  Removable_bottle_lid: { trans: [0, 1, 0], spinAlong: true },
  // 面板按钮：沿各自面板法线内陷
  MW_button_release: { trans: [0, 0, -1] },
  MW_button_start: { trans: [0, 0, -1] },
  MW_button_stop: { trans: [0, 0, -1] },
  Hood_fan_button: { trans: [0, 0, -1] },
  Hood_light_button: { trans: [0, 0, -1] },
  Induction_surface: { trans: [0, -1, 0] },
  LIGHT_BED_diffuser: { trans: [0, -1, 0] },
  Fabric_lampshade: { trans: [0, -1, 0] },
  Mouse_button_1: { trans: [0, -1, 0] },
  'Mouse_button_-1': { trans: [0, -1, 0] },
};

// 窗：规格把整窗根节点当窗扇，直接转会把窗帘/窗框/窗台一起甩出去。
// 只驱动玻璃 + 竖梃组成的可开启部分，绕左侧竖梃的竖直轴外开。
const WINDOW_SUBPARTS = /_glass$|_mullion/;

// 规格节点 -> GLB 中真正承载几何的高模节点（旧空枢轴无 mesh）
const REDIRECT = {
  DOOR_BED_EAST_hinge: 'LH15808__obj_0003_door_leaf_axis_01',
  DOOR_BED_EAST_lever: 'LH15808__obj_0003_lever_axis_01',
  DOOR_BED_EAST_lever001: 'LH15808__obj_0003_lever_axis_01',
  DOOR_BED_EAST_thumb: 'LH15808__obj_0003_privacy_turn_axis_01',
  DOOR_BED_EAST_thumb001: 'LH15808__obj_0003_privacy_turn_axis_01',
  DOOR_BED_NORTH_hinge: 'LH15808__gpt_s0_01_door_swing_axis_01',
  DOOR_BED_NORTH_lever: 'LH15808__gpt_s0_01_press_lever_axis_01',
  DOOR_BED_NORTH_lever001: 'LH15808__gpt_s0_01_press_lever_axis_01',
  DOOR_BED_NORTH_thumb: 'LH15808__gpt_s0_01_turn_privacy_lock_axis_01',
  DOOR_BED_NORTH_thumb001: 'LH15808__gpt_s0_01_turn_privacy_lock_axis_01',
  AC_louver: 'LH15808__gpt_s0_00_swing_vane_axis_01',
  Switch_rocker_bedroom: 'LH15808__obj_0001_bedroom_bearing_axis_01',
  Switch_rocker_toilet: 'LH15808__obj_0001_toilet_bearing_axis_01',
  Bed_lamp_plug: 'LH15808__reading_light_flex_reading_light_flex_plug_axis_01',
  Floor_lamp_illumination: 'Fabric_lampshade',
};

// 旧卧室门与高模门根坐标完全相同，两套门扇/门框叠在一起。
// 隐藏旧的可动与可见几何，保留空枢轴以维持交互索引与状态机。
const HIDE_SUBTREE = ['DOOR_BED_EAST', 'DOOR_BED_NORTH'];

// 灯开关（press / 翘板）-> 受控 glTF 点光
const LIGHT_MAP = {
  Floor_lamp_illumination: ['Floor lamp illumination'],
  Fabric_lampshade: ['Floor lamp illumination'],
  LIGHT_BED_diffuser: ['LIGHT_BED'],
  LH15808__bed_downlight_opal_diffuser_disc_01: ['LIGHT_BED'],
  Switch_rocker_bedroom: ['LIGHT_BED'],
  Switch_rocker_toilet: ['LIGHT_BATH'],
  Hood_light_button: ['Hood task illumination'],
  Induction_surface: [],
};

// 发光材质联动（按材质名精确匹配，避免共享材质串色）
const EMISSIVE_MAP = {
  Floor_lamp_illumination: ['Lampshade warm linen'],
  Fabric_lampshade: ['Lampshade warm linen'],
  LIGHT_BED_diffuser: ['Opal diffuser', 'MAT__ceiling_downlight_opal_lens'],
};

const DEG = Math.PI / 180;

function kinOf(key) {
  return KIN[key] || KIN[REDIRECT[key]] || null;
}

// 把规格 axis 从 Blender Z-up 语义转成 three Y-up（仅作兜底）
function specAxisToThree(a) {
  const v = a || [0, 0, 1];
  return new THREE.Vector3(v[0], -v[2], v[1]);
}

// 入户门整扇封死：不允许开、不允许压把手、不允许上锁/开锁。
// 原因：这间房是「室内漫游」，一旦门开了人就能走到街上，回不来也没有意义。
// 想恢复 = 把这个数组清空（或删掉这条判断）。
const LOCKED_PREFIX = ['DOOR_ENTRY'];

export class InteractionRuntime {
  constructor(scene, glbScene, actions) {
    this.scene = scene;
    this.glbScene = glbScene;
    this.actions = actions;
    this.index = buildActionIndex(actions);

    this.state = new Map();
    this.animating = new Map();
    this.spinning = new Map();
    this.nodeCache = new Map();
    this.driverCache = new Map();
    this.windowRigs = new Map();
    this.doorLeaves = [];      // 供碰撞模块每帧刷新动态盒体

    this._hideDuplicateDoors();
    this._cacheEmissive();

    this.interactables = [];
    // 高模驱动节点 -> 规格节点 的反查表。
    // 规格节点是空枢轴，真正有网格的是 REDIRECT 指的高模节点；
    // 点中高模网格时沿父链只能找到高模名，必须靠这张表换回规格节点，
    // 否则"看着点上了，但 index 里没有这个名字"，动作永远不触发。
    this.driverToSpec = new Map();
    for (const [spec, drv] of Object.entries(REDIRECT)) {
      const k = sanitizeNodeName(drv);
      if (!this.driverToSpec.has(k)) this.driverToSpec.set(k, spec);
    }
    this.collectInteractables();

    const w = this.find('Sink_visual_water');
    if (w) { w.visible = false; w.userData._water = true; }
  }

  find(name) {
    const key = sanitizeNodeName(name);
    if (this.nodeCache.has(key)) return this.nodeCache.get(key);
    const o = findNodeByName(this.glbScene, key);
    this.nodeCache.set(key, o);
    return o;
  }

  _hideDuplicateDoors() {
    for (const rootName of HIDE_SUBTREE) {
      const root = this.find(rootName);
      if (!root) continue;
      root.traverse(o => {
        if (o.isMesh) { o.visible = false; o.userData._hiddenDuplicate = true; }
      });
    }
  }

  // 记录所有自发光材质的基线，供开关灯精确还原
  _cacheEmissive() {
    this.emissiveMats = new Map();
    this.glbScene.traverse(o => {
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m || !m.emissive || this.emissiveMats.has(m.uuid)) continue;
        const e = m.emissive;
        if (e.r + e.g + e.b <= 0) continue;
        this.emissiveMats.set(m.uuid, {
          mat: m, name: m.name,
          color: e.clone(),
          intensity: m.emissiveIntensity !== undefined ? m.emissiveIntensity : 1,
        });
      }
    });
  }

  _setEmissive(names, on) {
    for (const rec of this.emissiveMats.values()) {
      if (!names.includes(rec.name)) continue;
      if (on) {
        rec.mat.emissive.copy(rec.color);
        rec.mat.emissiveIntensity = rec.intensity;
      } else {
        rec.mat.emissive.setRGB(0, 0, 0);
        rec.mat.emissiveIntensity = 0;
      }
    }
  }

  _toggleLightFor(nodeName, on) {
    const key = sanitizeNodeName(nodeName);
    const targets = (LIGHT_MAP[key] || []).map(sanitizeNodeName);
    if (targets.length) {
      this.glbScene.traverse(o => {
        if (o.isLight && targets.includes(sanitizeNodeName(o.name))) {
          if (o.userData._baseIntensity === undefined) o.userData._baseIntensity = o.intensity;
          o.intensity = on ? o.userData._baseIntensity : 0;
        }
      });
    }
    const em = EMISSIVE_MAP[key];
    if (em) this._setEmissive(em, on);
  }

  // 收集可交互对象：mesh、带 mesh 子级的父节点、规格指定的空枢轴
  collectInteractables() {
    const seen = new Set();
    this.glbScene.traverse(o => {
      const n = sanitizeNodeName(o.name || '');
      const hasMeshChild = o.children && o.children.some(c => c.isMesh);
      if (!o.isMesh && !hasMeshChild && !this.index.has(n)) return;
      if (this.index.has(n) && !seen.has(n)) {
        seen.add(n);
        o.userData.interactive = true;
        o.userData.actionNodes = n;
        this.interactables.push(o);
        this.initState(o, this.index.get(n));
      }
    });
    // 高模驱动节点也要能被射线拾取（规格节点是空枢轴，拾取不到）
    for (const target of Object.values(REDIRECT)) {
      const o = this.find(target);
      if (o && !o.userData.interactive) {
        o.userData.interactive = true;
        o.userData.driverFor = true;
        this.interactables.push(o);
      }
    }
  }

  initState(obj, actionList) {
    const s = { handle: 0, lock: 0, release: 0, running: 0, fan: 0, flow: 0, open: 0, on: 0 };
    for (const a of actionList) {
      if (a.state) for (const st of a.state) if (!(st in s)) s[st] = 0;
      if (!obj.userData._origPos) obj.userData._origPos = obj.position.clone();
      if (!obj.userData._origQuat) obj.userData._origQuat = obj.quaternion.clone();
      if (!obj.userData._origScale) obj.userData._origScale = obj.scale.clone();
    }
    const ent = (actionList[0] && actionList[0].entity) || sanitizeNodeName(obj.name);
    if (!this.state.has(ent)) this.state.set(ent, s);
    this.state.set(sanitizeNodeName(obj.name), this.state.get(ent));
  }

  getState(nodeName) {
    const key = sanitizeNodeName(nodeName);
    if (this.state.has(key)) return this.state.get(key);
    const acts = this.index.get(key);
    const ent = (acts && acts[0] && acts[0].entity) || key;
    if (this.state.has(ent)) { this.state.set(key, this.state.get(ent)); return this.state.get(ent); }
    const s = { handle: 0, lock: 0, release: 0, running: 0, fan: 0, flow: 0, open: 0, on: 0 };
    this.state.set(ent, s);
    this.state.set(key, s);
    return s;
  }

  gateSatisfied(action, nodeName) {
    const g = action.gate;
    if (!g || g === '无') return true;
    const s = this.getState(nodeName);
    if (g.includes('handle') && g.includes('lock')) return (s.handle >= 0.75) && (s.lock === 0);
    if (g.includes('release')) return s.release > 0.5;
    if (g.includes('running') && g.includes('open')) return s.running === 1 && s.open === 0;
    if (g.includes('fan')) return s.fan === 1;
    if (g.includes('flow')) return s.flow > 0;
    if (g.includes('把手')) return s.handle > 0.5;
    return true;
  }

  // 解析真正承载几何的驱动对象
  _driver(key, action) {
    const ck = key + '|' + (action ? action.part : '');
    if (this.driverCache.has(ck)) return this.driverCache.get(ck);
    let obj = null;
    const redir = REDIRECT[key];
    if (redir) obj = this.find(redir);
    if (!obj) obj = this.find(key);
    // 窗：只驱动玻璃 + 竖梃，绕左竖梃竖直轴
    if (obj && /^WIN_/.test(key)) obj = this._windowRig(key, obj);
    this.driverCache.set(ck, obj);
    return obj;
  }

  _windowRig(key, root) {
    if (this.windowRigs.has(key)) return this.windowRigs.get(key);
    const parts = [];
    let minX = Infinity;
    for (const c of root.children) {
      if (!WINDOW_SUBPARTS.test(sanitizeNodeName(c.name))) continue;
      parts.push(c);
      minX = Math.min(minX, c.position.x);
    }
    if (!parts.length) { this.windowRigs.set(key, root); return root; }
    const rig = new THREE.Group();
    rig.name = key + '__openable_rig';
    root.add(rig);
    rig.position.set(minX, 0, 0);
    root.updateMatrixWorld(true);
    for (const p of parts) rig.attach(p);   // attach 保持世界位姿不变
    rig.userData._origPos = rig.position.clone();
    rig.userData._origQuat = rig.quaternion.clone();
    rig.userData._origScale = rig.scale.clone();
    this.windowRigs.set(key, rig);
    return rig;
  }

  // 把一个被点中的对象解析成规格节点名：
  // 先沿父链找 index 命中，再沿父链查「高模驱动节点」反查表。
  resolveActionKey(obj) {
    // 拾取代理（PICK_<规格节点>）直接映射回规格节点
    let q0 = obj, g0 = 0;
    while (q0 && g0++ < 4) {
      const k0 = sanitizeNodeName(q0.name || '');
      if (k0.startsWith('PICK_')) {
        const spec = k0.slice(5);
        if (this.index.has(spec)) return spec;
      }
      q0 = q0.parent;
    }
    let p = obj, guard = 0;
    while (p && guard++ < 64) {
      const k = sanitizeNodeName(p.name || '');
      if (this.index.has(k)) return k;
      p = p.parent;
    }
    let q = obj; guard = 0;
    while (q && guard++ < 64) {
      const k = sanitizeNodeName(q.name || '');
      if (this.driverToSpec.has(k)) return this.driverToSpec.get(k);
      q = q.parent;
    }
    return null;
  }

  // 该节点是否属于「封死」的实体（入户门）
  isLocked(nodeName) {
    const key = sanitizeNodeName(nodeName);
    return LOCKED_PREFIX.some(p => key.startsWith(p));
  }

  // 触发某节点交互。slot 用于同节点多动作（如龙头把手的「抬起」与「冷热转向」）
  trigger(nodeName, slot = 0) {
    const key = sanitizeNodeName(nodeName);
    if (this.isLocked(key)) return false;   // 入户门锁死
    const actions = this.index.get(key);
    if (!actions || !actions.length) return false;
    const action = actions[Math.min(slot, actions.length - 1)];
    const s = this.getState(key);
    const obj = this._driver(key, action);
    if (!obj) return false;

    const kin = kinOf(key) || {};
    const travel = action.travel || {};
    const unit = travel.unit || 'deg';
    const min = travel.min ?? 0;
    const max = travel.max ?? 0;
    const sign = kin.sign || 1;

    if (!obj.userData._origPos) obj.userData._origPos = obj.position.clone();
    if (!obj.userData._origQuat) obj.userData._origQuat = obj.quaternion.clone();
    if (!obj.userData._origScale) obj.userData._origScale = obj.scale.clone();

    const dof = action.dof;

    if (dof === 'revolute' || dof === 'spin' || (dof === 'translate' && unit === 'deg')) {
      // 旋转（含「瓶盖 translate 但 unit=deg」这类规格笔误）
      let axisArr = kin.rot;
      if (slot > 0 && kin.rot2) axisArr = kin.rot2;
      const axis = axisArr ? new THREE.Vector3(...axisArr) : specAxisToThree(action.axis);
      const stateKey = slot > 0 ? 'angle2' : 'angle';
      const cur = s[stateKey] ?? 0;
      const target = (Math.abs(cur - min) < 1e-6) ? max : min;
      s[stateKey] = target;
      this.animateRotate(obj, axis, cur, target, dof === 'spin', key + '|' + slot);
      this._afterRotate(action, s, key, target, max, min);
      return true;
    }

    if (dof === 'translate' || dof === 'press') {
      const axis = kin.trans ? new THREE.Vector3(...kin.trans) : specAxisToThree(action.axis);
      const cur = s.trans ?? 0;
      let target;
      if (dof === 'press') target = cur > 0 ? 0 : max;
      else target = (Math.abs(cur - min) < 1e-6) ? max : min;
      s.trans = target;
      this.animateTranslate(obj, axis, cur, target, unit, sign, key);
      if (kin.spinAlong) {
        // 瓶盖：上升同时旋出
        this.animateRotate(obj, new THREE.Vector3(0, 1, 0), 0, target > 0 ? 185 : 0, false, key + '|lidspin');
      }
      this._afterTranslate(action, s, key, target, max);
      return true;
    }

    if (dof === 'scale') {
      const cur = s.scale ?? 0;
      const target = cur > 0.5 ? 0 : 1;
      s.scale = target;
      this.animateScale(obj, cur, target, key);
      s.flow = target;
      obj.visible = target > 0.001;
      return true;
    }

    return false;
  }

  _afterRotate(action, s, key, target, max, min) {
    const st = action.state || [];
    const active = Math.abs(target - min) > 1e-6;
    const norm = (max !== min) ? Math.abs((target - min) / (max - min)) : 0;
    for (const name of st) {
      if (name === 'open' || name === 'freezer' || name === 'refrigerator' ||
          name === 'lid' || name === 'seat' || name === 'louver') {
        s[name] = active ? 1 : 0;
      } else if (name === 'handle') {
        s.handle = norm;
      } else if (name === 'lock') {
        s.lock = active ? 1 : 0;
      } else if (name === 'flow') {
        s.flow = active ? 1 : 0;
        this._syncWater(s.flow > 0);
      } else if (name === 'temperature') {
        s.temperature = norm;
      } else if (name === 'bedroom' || name === 'toilet') {
        s[name] = active ? 1 : 0;
        this._toggleLightFor(key, active);
      } else if (name === 'power' || name === 'running' || name === 'fan') {
        s[name] = active ? 1 : 0;
      }
    }
    // 把手压下 -> 斜舌回缩
    if (st.includes('handle')) this._syncLatch(key, s.handle);
    // 门扇开合登记，供碰撞模块刷新动态盒
    if (action.part && action.part.includes('门')) this._registerLeaf(key);
  }

  _afterTranslate(action, s, key, target, max) {
    const st = action.state || [];
    const active = Math.abs(target) > 1e-6;
    for (const name of st) {
      if (name === 'release' || name === 'start' || name === 'stop') s[name] = active ? 1 : 0;
      else if (name === 'fan') { s.fan = active ? 1 : 0; this._syncSpin('Hood_fan_rotor', s.fan === 1); }
      else if (name === 'light') { s.light = active ? 1 : 0; this._toggleLightFor('Hood_light_button', active); }
      else if (name === 'on') { s.on = active ? 1 : 0; this._toggleLightFor(key, active); }
      else if (name === 'lock') s.lock = active ? 1 : 0;
      else if (name === 'press') s.press = active ? 1 : 0;
      else if (name.startsWith('drawer_')) s[name] = active ? 1 : 0;
      else if (name === 'height' || name === 'withdraw' || name === 'lift') s[name] = active ? 1 : 0;
    }
    if (st.includes('release') && s.release > 0.5) {
      // 微波炉开门键按下后炉门可开
      const mh = this.index.get('Microwave_door_hinge');
      if (mh) this.getState('Microwave_door_hinge').release = 1;
    }
    if (action.part && (action.part.includes('抽屉') || action.part.includes('门'))) this._registerLeaf(key);
  }

  _syncWater(on) {
    const w = this.find('Sink_visual_water');
    if (!w) return;
    w.visible = on;
    if (!w.userData._origScale) w.userData._origScale = w.scale.clone();
    w.scale.copy(w.userData._origScale).multiplyScalar(on ? 1 : 0.001);
  }

  _syncLatch(doorKey, handleNorm) {
    const ent = doorKey.replace(/_lever.*$|_thumb.*$|_hinge$/, '');
    const latch = this.find(ent + '_latch');
    if (!latch) return;
    const la = (this.index.get(sanitizeNodeName(ent + '_latch')) || [])[0];
    if (!la) return;
    if (!latch.userData._origPos) latch.userData._origPos = latch.position.clone();
    const kin = kinOf(sanitizeNodeName(ent + '_latch')) || {};
    const axis = kin.trans ? new THREE.Vector3(...kin.trans) : new THREE.Vector3(1, 0, 0);
    const dist = ((la.travel.max ?? 0) / 1000) * handleNorm;
    latch.position.copy(latch.userData._origPos).addScaledVector(axis, dist);
  }

  _registerLeaf(key) {
    const obj = this._driver(key, null);
    if (obj && !this.doorLeaves.includes(obj)) this.doorLeaves.push(obj);
  }

  _syncSpin(key, on) {
    const obj = this._driver(key, null);
    if (!obj) return;
    if (!obj.userData._origQuat) obj.userData._origQuat = obj.quaternion.clone();
    if (on) this.spinning.set(key, { obj, ang: 0, speed: 6.0 });
    else this.spinning.delete(key);
  }

  animateRotate(obj, axis, from, to, isSpin, key) {
    if (!obj.userData._origQuat) obj.userData._origQuat = obj.quaternion.clone();
    this.animating.set(key + '|rot', {
      obj, type: 'rotate',
      axis: axis.clone().normalize(),
      base: obj.userData._origQuat.clone(),
      from: from * DEG, to: to * DEG,
      t: 0, dur: isSpin ? 1.5 : 0.6, isSpin,
    });
  }

  animateTranslate(obj, axis, from, to, unit, sign, key) {
    if (!obj.userData._origPos) obj.userData._origPos = obj.position.clone();
    const dist = (unit === 'mm' ? (to - from) / 1000 : (to - from)) * sign;
    this.animating.set(key + '|trans', {
      obj, type: 'translate',
      axis: axis.clone().normalize(),
      base: obj.userData._origPos.clone(),
      dist, t: 0, dur: 0.5,
    });
  }

  animateScale(obj, from, to, key) {
    if (!obj.userData._origScale) obj.userData._origScale = obj.scale.clone();
    this.animating.set(key + '|scale', {
      obj, type: 'scale', base: obj.userData._origScale.clone(),
      from, to, t: 0, dur: 0.4,
    });
  }

  // 复位单个节点（含其全部动作状态）
  reset(nodeName) {
    const key = sanitizeNodeName(nodeName);
    const obj = this._driver(key, null) || this.find(key);
    if (obj) {
      if (obj.userData._origPos) obj.position.copy(obj.userData._origPos);
      if (obj.userData._origQuat) obj.quaternion.copy(obj.userData._origQuat);
      if (obj.userData._origScale) obj.scale.copy(obj.userData._origScale);
    }
    for (const [k, a] of this.animating) if (a.obj === obj) this.animating.delete(k);
    const s = this.getState(key);
    for (const k in s) s[k] = 0;
    this._syncWater(false);
  }

  // 有动画在跑吗（门扇盒只需在这时重算）
  isAnimating() {
    return this.animating.size > 0 || (this.spinning && this.spinning.size > 0);
  }

  update(dt) {
    const q = new THREE.Quaternion();
    for (const [key, a] of this.animating) {
      a.t += dt;
      let p = Math.min(a.t / a.dur, 1);
      p = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) * (-2 * p + 2) / 2;

      if (a.type === 'rotate') {
        // 保留基础四元数：base * delta，绕节点自身原点的局部轴
        q.setFromAxisAngle(a.axis, a.from + (a.to - a.from) * p);
        a.obj.quaternion.copy(a.base).multiply(q);
        if (p >= 1 && !a.isSpin) this.animating.delete(key);
        if (p >= 1 && a.isSpin) this.animating.delete(key);
      } else if (a.type === 'translate') {
        a.obj.position.copy(a.base).addScaledVector(a.axis, a.dist * p);
        if (p >= 1) this.animating.delete(key);
      } else if (a.type === 'scale') {
        const sc = a.from + (a.to - a.from) * p;
        a.obj.scale.copy(a.base).multiplyScalar(sc > 0 ? sc : 0.001);
        if (p >= 1) this.animating.delete(key);
      }
    }
    // 持续旋转（风机叶轮等）
    for (const [, sp] of this.spinning) {
      sp.ang += sp.speed * dt;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), sp.ang);
      sp.obj.quaternion.copy(sp.obj.userData._origQuat).multiply(q);
    }
  }
}
