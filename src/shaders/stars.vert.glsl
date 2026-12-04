#version 300 es
precision highp float;
layout(location=0) in vec4 aPos;   // xyz: dir (sky) or world pos; w: type (0 sky, 1 world)
layout(location=1) in vec4 aData;  // x brightness, y temperature, z phase
uniform vec3 uCam; uniform mat3 uRot; uniform vec2 uTan; uniform float uDpr,uTime,uAmt,uFade;
uniform vec3 uTint; uniform vec4 uPlanet; uniform float uMarchFar;
out vec3 vCol; out float vA;
void main(){
  vec3 w = aPos.w<0.5 ? aPos.xyz : aPos.xyz-uCam;
  float dist=length(w); vec3 dir=w/dist;
  vec3 v=transpose(uRot)*dir;
  float bright=aData.x;
  if(aPos.w>0.5){ bright=aData.x*clamp(60.0/dist,0.15,3.0); }
  // occluded by the planet?
  if(uPlanet.w>0.0){ vec3 oc=uCam-uPlanet.xyz; float b=dot(oc,dir); float c=dot(oc,oc)-uPlanet.w*uPlanet.w; float h=b*b-c;
    if(h>0.0 && -b-sqrt(h)>0.0 && (aPos.w<0.5 || -b-sqrt(h)<dist)) bright*=1.0-smoothstep(0.0,0.3,exp(-max(-b-sqrt(h)-uMarchFar*0.8,0.0)/60.0)); }
  bright*=uAmt*uFade*(0.93+0.07*sin(uTime*(0.7+aData.z)+aData.z*40.0));
  vec3 cool=vec3(0.72,0.82,1.0), warm=vec3(1.0,0.78,0.58);
  vCol=mix(mix(warm,cool,aData.y),uTint,0.45);
  float sz=(1.1+pow(bright,0.6)*2.6)*uDpr;
  vA=clamp(bright,0.0,2.5);
  gl_PointSize=v.z<0.0 && vA>0.004 ? sz : 0.0;
  gl_Position=vec4(v.x/(uTan.x),v.y/(uTan.y),0.0,-v.z);
}