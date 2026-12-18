import {readFileSync} from 'node:fs';
import {strict as assert} from 'node:assert';
import {makeTrack} from './track.mjs';
function read(name) {return readFileSync(new URL('./assets/'+name,import.meta.url))}
function glb(name){
 const bytes=read(name);
 assert.equal(bytes.toString('ascii',0,4),'glTF');
 assert.equal(bytes.readUInt32LE(4),2);
 assert.equal(bytes.length,bytes.readUInt32LE(8));
 return JSON.parse(bytes.toString('utf8',20,20+bytes.readUInt32LE(12)));
}
const car=glb('Astra_SportR.glb'),map=glb('Coastal.glb');
const data=JSON.parse(read('track.json'));
const t=makeTrack(data);
assert.equal(data.points.length,1123);
assert.equal(car.animations.length,1);
for(const name of ['Hinge_Hood','Hinge_Hatch',...['FL','FR','RL','RR'].flatMap(k=>['SO_Spin_'+k,'SO_Steer_'+k,'Hinge_Door_'+k])]){
 assert(car.nodes.some(n=>n.name===name),name);
}
for(const cp of t.checkpoints){
 const node=map.nodes.find(n=>n.name===cp.name);
 assert(node);
 assert((node.translation||[0,0,0]).every((c,i)=>Math.abs(c-cp.position[i])<.001));
}
for(let s=0;s<t.length;s+=.25){
 const c=t.sample(s);
 const n=t.nearest(c.x,c.z);
 assert(Math.abs(t.delta(s,n.s))<.001);
 assert(Math.abs(c.y-n.y)<.001);
}
assert(Math.abs(t.delta(t.length-1,2)-3)<1e-6);
assert(Math.abs(t.sample(-4).z+4)<.001);
console.log('OK',t.length,'m',t.checkpoints.length,'gates',car.nodes.length,'car nodes');
assert.equal(data.closed,true);
assert.equal(data.roadWidth,12);
assert.equal(data.checkpoints.length,4);
assert(map.nodes.some(o=>o.name==='SM_Track_Road'));
for(const [start,end] of [data.tunnel,...data.bridges]){
 assert(start>=0 && end>start && end<data.points.length);
}
for (const p of data.points) {
 assert(Math.abs(Math.hypot(...p.tangent)-1)<.0001);
}
for (const m of map.meshes) for(const p of m.primitives) {
 const a=map.accessors[p.attributes.POSITION];
 assert.equal(a.type,'VEC3');
 for(const i of Object.values(p.attributes)){
   const attr=map.accessors[i];
   assert.equal(attr.count,a.count);
   const v=map.bufferViews[attr.bufferView];
   assert.equal(v.byteOffset%4,0);
   assert.equal((v.byteLength/attr.count)%4,0);
   assert(v.byteOffset+v.byteLength<=map.buffers[0].byteLength);
 }
}
console.log('OK',map.meshes.length,'map meshes,',map.nodes.length,'map nodes');
