// collision.js
// 公寓漫游碰撞体：从 GLB 实际几何构建 XZ 平面 AABB 障碍集 + 门扇动态盒。
//
// 设计要点
//  1) 旧实现用 /wall|partition/ 正则匹配 mesh 名，但本模型的墙板叫
//     North / South / West / East / Bedroom north / Bathroom east / Sage headwall …
//     一个都匹配不上 —— 连墙都没有碰撞体，家具更是完全没有。
//     现改为「按根节点几何尺寸筛选」，不依赖命名。
//  2) 障碍判定采用「腰部高度」规则：只收录底面低于地面上方 1.05m、
//     且顶面高于地面上方 0.22m 的物体。这样椅子/床/沙发/柜体/墙板会挡人，
//     而吊柜、抽油烟机、吊灯、镜面、毛巾等悬空件不会把人卡在过道里。
//  3) 门扇是可动几何：静态盒只取门框/门楣，门扇盒每帧按当前位姿重算，
//     开门后能让出通道，关门后重新挡住。
//  4) 分轴推出（先 X 后 Z），沿墙面自然滑行，不会一撞就停死。

import * as THREE from 'three';

export const FLOOR_Y = -1.4825;      // 地板顶面（GLB 实测）
const BLOCK_TOP = FLOOR_Y + 1.05;    // 高于此底面的物体视为悬空，不挡人
const STEP_OVER = FLOOR_Y + 0.22;    // 低于此顶面的物体视为地毯/薄件，可跨过

// 这些根节点是门：静态部分只取门框，门扇单独做动态盒
const DOOR_LEAF_OF_ROOT = {
  DOOR_BATH: 'DOOR_BATH_hinge',
  DOOR_OFFICE: 'DOOR_OFFICE_hinge',
  DOOR_ENTRY: 'DOOR_ENTRY_hinge',
  'LH15808__obj_0003_root_01': 'LH15808__obj_0003_door_leaf_axis_01',
  'LH15808__gpt_s0_01_root_01': 'LH15808__gpt_s0_01_door_swing_axis_01',
};
// 旧卧室门几何已被高模取代并隐藏，整根跳过
const SKIP_ROOTS = new Set(['DOOR_BED_EAST', 'DOOR_BED_NORTH']);
const SKIP_PREFIX = ['Oak floor plank', 'Ceiling slab', 'Presentation ground'];
const SKIP_EXACT = new Set(['RUG_01', 'Sink_visual_water']);

const san = (n) => String(n || '').replace(/\s/g, '_').replace(/[\[\]\.:\/]/g, '');

// 跳过 visible=false 的隐藏几何（Box3.setFromObject 不区分可见性）
function visibleBox(obj, target) {
  target.makeEmpty();
  const box = new THREE.Box3();
  obj.updateWorldMatrix(true, true);
  obj.traverse(o => {
    if (!o.isMesh || o.visible === false) return;
    let p = o;
    let hidden = false;
    while (p) { if (p.visible === false) { hidden = true; break; } p = p.parent; }
    if (hidden) return;
    const g = o.geometry;
    if (!g) return;
    if (!g.boundingBox) g.computeBoundingBox();
    box.copy(g.boundingBox).applyMatrix4(o.matrixWorld);
    target.union(box);
  });
  return target;
}

function qualifies(box) {
  if (box.isEmpty()) return false;
  return box.min.y < BLOCK_TOP && box.max.y > STEP_OVER;
}

function toRect(box, name) {
  return {
    name,
    minX: box.min.x, maxX: box.max.x,
    minZ: box.min.z, maxZ: box.max.z,
    minY: box.min.y, maxY: box.max.y,
  };
}

export class CollisionWorld {
  constructor(glbScene) {
    this.statics = [];      // rect[]
    this.dynamics = [];     // { obj, rect, active }[]
    this.dynamicRects = []; // rect[]，与 dynamics 同序，供解算直接迭代
    this.debug = { roots: 0, kept: 0, doors: 0 };
    this._build(glbScene);
    this.bounds = this._buildBounds();   // 室内净空矩形（硬约束：人不能出屋）
  }

  _build(glbScene) {
    glbScene.updateMatrixWorld(true);
    const box = new THREE.Box3();
    const leafBox = new THREE.Box3();

    for (const root of glbScene.children) {
      const name = root.name || '';
      this.debug.roots++;
      if (SKIP_ROOTS.has(name)) continue;
      if (SKIP_EXACT.has(name)) continue;
      if (SKIP_PREFIX.some(p => name.startsWith(p))) continue;

      const leafName = DOOR_LEAF_OF_ROOT[name];
      if (leafName) {
        // 找门扇枢轴
        let leaf = null;
        root.traverse(o => { if (san(o.name) === san(leafName)) leaf = o; });
        if (leaf) {
          // 静态：门根减去门扇子树
          const leafSet = new Set();
          leaf.traverse(o => leafSet.add(o));
          box.makeEmpty();
          const tmp = new THREE.Box3();
          root.traverse(o => {
            if (!o.isMesh || leafSet.has(o) || o.visible === false) return;
            let p = o, hidden = false;
            while (p) { if (p.visible === false) { hidden = true; break; } p = p.parent; }
            if (hidden) return;
            const g = o.geometry;
            if (!g.boundingBox) g.computeBoundingBox();
            tmp.copy(g.boundingBox).applyMatrix4(o.matrixWorld);
            box.union(tmp);
          });
          // 门框在平面上的投影往往横跨整个门洞（门楣/两侧门套连成一片），
          // 若整块收录会把门洞封死，开门也过不去。
          // 正解：门洞的封堵完全交给门扇动态盒 —— 关门时叶盒覆盖门洞，
          // 开门时叶盒摆向一侧自动让出通道；两侧门套已由相邻墙板覆盖。
          if (qualifies(box)) this.debug.kept++;
          // 动态：门扇
          visibleBox(leaf, leafBox);
          if (qualifies(leafBox)) {
            const rect = toRect(leafBox, name + ':leaf');
            this.dynamics.push({ obj: leaf, rect, active: true });
            this.dynamicRects.push(rect);
            this.debug.doors++;
          }
          continue;
        }
      }

      visibleBox(root, box);
      if (qualifies(box)) { this.statics.push(toRect(box, name)); this.debug.kept++; }
    }
  }

  // 室内净空矩形：取全部障碍体的并集外框（外墙必然是最外层），再退回一个墙厚。
  // 这是最后一道保险 —— 门开着、窗有缝、几何有洞，人都不会跑出房子。
  //
  // 曾经按 North/South/East/West 名字找外墙，结果 South_rooms_north（内隔墙）
  // 被当成南外墙，把整个南区圈到边界外，卧室/卫生间/书房都进不去。故改为几何外框。
  _buildBounds() {
    const WALL = 0.12;                    // 墙厚（GLB 实测 0.12m）
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const c of this.statics) {
      if (c.maxY < STEP_OVER) continue;   // 地毯类不算
      if (c.minX < minX) minX = c.minX;
      if (c.maxX > maxX) maxX = c.maxX;
      if (c.minZ < minZ) minZ = c.minZ;
      if (c.maxZ > maxZ) maxZ = c.maxZ;
    }
    if (!isFinite(minX) || !isFinite(maxX) || !isFinite(minZ) || !isFinite(maxZ)) return null;
    const b = { minX: minX + WALL, maxX: maxX - WALL, minZ: minZ + WALL, maxZ: maxZ - WALL };
    return (b.minX < b.maxX && b.minZ < b.maxZ) ? b : null;
  }

  // 每帧刷新门扇盒（只有 5 扇，开销可忽略）
  refreshDynamic() {
    const b = new THREE.Box3();
    for (const d of this.dynamics) {
      visibleBox(d.obj, b);
      if (b.isEmpty()) continue;
      d.rect.minX = b.min.x; d.rect.maxX = b.max.x;
      d.rect.minZ = b.min.z; d.rect.maxZ = b.max.z;
      d.rect.minY = b.min.y; d.rect.maxY = b.max.y;
      d.active = qualifies(b);
    }
  }

  // 分轴推出。pos 就地修改；prev 是本帧移动前的位置。
  //
  // 旧实现有一个会把玩家弹飞的缺陷：当 prev 已经落在某个膨胀盒「内部」时，
  // 它按最近的一侧把玩家推出去 —— 遇到大盒子（墙板、柜体）就直接跨过整块障碍，
  // 表现为「往前走两步突然回到原地」。现在改为：绝不选对侧，x 轴走不动就退回本轴的原值，
  // 交给另一轴处理；只有 prev 在盒外、本帧才接触时，才夹到近侧边界。
  resolve(pos, prev, radius) {
    const r = radius;
    const lists = [this.statics, this.dynamicRects];
    const SKIN = 1e-3;
    const clampX = (p, c) => {
      if (p.z + r <= c.minZ || p.z - r >= c.maxZ) return false;
      if (p.x + r <= c.minX || p.x - r >= c.maxX) return false;
      if (prev.x <= c.minX - r) { p.x = Math.min(p.x, c.minX - r - SKIN); return true; }
      if (prev.x >= c.maxX + r) { p.x = Math.max(p.x, c.maxX + r + SKIN); return true; }
      p.x = prev.x;                 // 已陷入：本轴不推进，避免弹到对侧
      return true;
    };
    const clampZ = (p, c) => {
      if (p.x + r <= c.minX || p.x - r >= c.maxX) return false;
      if (p.z + r <= c.minZ || p.z - r >= c.maxZ) return false;
      if (prev.z <= c.minZ - r) { p.z = Math.min(p.z, c.minZ - r - SKIN); return true; }
      if (prev.z >= c.maxZ + r) { p.z = Math.max(p.z, c.maxZ + r + SKIN); return true; }
      p.z = prev.z;
      return true;
    };

    // 先 X 后 Z，各扫两遍（两遍足够处理贴墙滑行；再多也不会更准）
    for (let pass = 0; pass < 2; pass++) {
      for (const list of lists) {
        for (const c of list) {
          if (c.active === false) continue;
          clampX(pos, c);
        }
      }
      for (const list of lists) {
        for (const c of list) {
          if (c.active === false) continue;
          clampZ(pos, c);
        }
      }
    }

    // 室内硬边界：无论门开没开、几何有没有缺口，都不许出屋
    if (this.bounds) {
      const b = this.bounds;
      const loX = b.minX + r, hiX = b.maxX - r;
      const loZ = b.minZ + r, hiZ = b.maxZ - r;
      if (pos.x < loX) pos.x = loX;
      if (pos.x > hiX) pos.x = hiX;
      if (pos.z < loZ) pos.z = loZ;
      if (pos.z > hiZ) pos.z = hiZ;
    }
    return pos;
  }

  // 调试：某点是否落在障碍内
  hitTest(x, z, radius) {
    const hits = [];
    for (const list of [this.statics, this.dynamicRects]) {
      for (const c of list) {
        if (c.active === false) continue;
        if (x + radius > c.minX && x - radius < c.maxX &&
            z + radius > c.minZ && z - radius < c.maxZ) hits.push(c.name);
      }
    }
    return hits;
  }
}
