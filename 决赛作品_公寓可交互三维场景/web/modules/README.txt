模块目录（均已启用，由 index.html 以 ES Module 引入）：
- interaction.js          交互状态机：170 动作索引/门控/toggle 动画/灯光与水流联动/高模门重定向/窗子集驱动
- procedural_material.js  程序化材质：FBM 噪波 shader，lights:true 接入渲染器真实光照，sRGB 线性化 + 色调映射/色彩空间输出 + 屏幕空间抗走样（dFdx/dFdy 频率钳制）
- collision.js            家具级 AABB 碰撞：98 静态障碍 + 5 门扇动态盒，分轴推出 + SKIN 防抖