import { TitleStageScene } from '/home/user/wt-p15-title/src/rendering/stage/stageScene';
import { projectPoint } from '/home/user/wt-p15-title/src/rendering/stage/stageCamera';
for (const [kit, w, h, compact] of [['scout',1440,900,false],['hauler',1440,900,false],['scout',390,844,true]] as const) {
  const s = new TitleStageScene(kit, true);
  const f = s.frame(10, { width: w, height: h, compact });
  const out = {x:0,y:0,depth:0};
  const rows = f.bodies.map((b) => { projectPoint(f.view, b.model[12]!, b.model[13]!, b.model[14]!, out); return `${b.mesh}:${Math.round(out.x)},${Math.round(out.y)}`; });
  console.log(kit, w, rows.join(' '));
}
