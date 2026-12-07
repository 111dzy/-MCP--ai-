// static_batch.js
// 静态合批：把「非交互、非程序化材质」的静态网格按材质合并成少数几个 Mesh，
// 把 draw call 从上千压到几百。视觉必须逐像素不变 —— 这是验收标准。
//
// 为什么只合这一类：
//   1) 交互对象（门扇、抽屉、开关…）有独立枢轴与动画，合进去就动不了 → 全部跳过；
//   2) 程序化木纹/石材材质在 shader 里用「对象原点」做逐对象色差（vOrigin），
//      合并后原点变成合并体的原点，逐板色差会整片拉平 → 这类材质一个都不动；
//   3) 其余是普通 PBR 材质（不锈钢、搪瓷、粉末喷涂等），合并前后着色完全一样。
//
// 合并方式：几何按 matrixWorld 烘到世界坐标，按材质分组用 mergeGeometries 合并，
// 原网格只置 visible=false（不删除），便于随时回滚与排查。

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const KEEP_ATTRS = ['position', 'normal', 'uv'];

function attrSig(g) {
  return KEEP_ATTRS.map(n => (g.attributes && g.attributes[n] ? '1' : '0')).join('') +
         (g.index ? 'i' : '-');
}

export function batchStatics(glbScene, runtime, opts = {}) {
  const MIN_GROUP = opts.minGroup || 8;
  const skipMats = new Set(opts.skipMaterialNames || []);

  const guarded = new Set(runtime.interactables);
  const isGuarded = (o) => {
    let p = o;
    while (p) { if (guarded.has(p)) return true; p = p.parent; }
    return false;
  };

  glbScene.updateMatrixWorld(true);

  const groups = new Map();
  glbScene.traverse(o => {
    if (!o.isMesh || !o.geometry) return;
    if (o.name && o.name.startsWith('BATCH__')) return;
    if (o.visible === false) return;
    if (isGuarded(o)) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    if (mats.length !== 1 || !mats[0]) return;
    const m = mats[0];
    if (skipMats.has(m.name)) return;
    if (o.geometry.morphAttributes && Object.keys(o.geometry.morphAttributes).length) return;
    const key = m.uuid + '|' + attrSig(o.geometry);
    if (!groups.has(key)) groups.set(key, { mat: m, list: [] });
    groups.get(key).list.push(o);
  });

  let batches = 0, hidden = 0, skipped = 0;
  for (const { mat, list } of groups.values()) {
    if (list.length < MIN_GROUP) { skipped += list.length; continue; }
    const geos = [];
    for (const o of list) {
      const src = o.geometry;
      if (!src.attributes || !src.attributes.position) continue;
      const g = new THREE.BufferGeometry();
      for (const n of KEEP_ATTRS) {
        if (src.attributes[n]) g.setAttribute(n, src.attributes[n].clone());
      }
      if (src.index) g.setIndex(src.index.clone());
      g.applyMatrix4(o.matrixWorld);
      geos.push(g);
    }
    if (geos.length < MIN_GROUP) { skipped += list.length; continue; }
    let geo = null;
    try { geo = mergeGeometries(geos, false); } catch (e) { geo = null; }
    if (!geo) {
      for (const g of geos) g.dispose();
      skipped += list.length;
      continue;
    }
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'BATCH__' + (mat.name || 'material');
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mesh.userData.batchStatic = true;
    mesh.userData.batchedCount = list.length;
    glbScene.add(mesh);
    for (const o of list) { o.visible = false; hidden++; }
    for (const g of geos) g.dispose();
    batches++;
  }

  return { batches, hidden, skipped, groups: groups.size };
}
