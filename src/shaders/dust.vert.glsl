#version 300 es
precision highp float;
layout(location=0) in vec4 aSeed;
uniform vec3 uCam,uOff; uniform mat3 uRot; uniform vec2 uTan,uRes;
uniform float uBox,uFocus,uDpr,uMax,uAmt,uTime,uFade;
uniform vec3 uC1,uC2;
uniform highp sampler3D uNoise;
out vec3 vCol; out float vA; out float vSoft;
void main(){
  vec3 rel=(fract(aSeed.xyz-(uCam-uOff)/uBox)-0.5)*uBox;
  float sway=aSeed.w*6.2831;
  rel+=vec3(sin(uTime*0.11+sway),cos(uTime*0.09+sway*1.3),sin(uTime*0.07+sway*0.7))*0.35;
  vec3 v=transpose(uRot)*rel;
  float z=-v.z;
  float edge=smoothstep(0.5,0.36,max(abs(rel.x),max(abs(rel.y),abs(rel.z)))/uBox);
  float on=step(aSeed.w,uAmt);
  // clumps and voids: density follows a slow 3D noise field in world space
  float clump=textureLod(uNoise,(uCam+rel)*0.035+vec3(0.37,0.11,0.73),0.0).b;
  on*=mix(0.12,1.7,smoothstep(0.32,0.72,clump));
  float coc=abs(z-uFocus)/max(z,0.05)*uFocus;
  float px=clamp(1.2+coc*9.0,1.0,uMax)*uDpr;
  float glow=fract(aSeed.w*91.7)>0.94 ? 3.2 : 1.0;
  vA=edge*on*glow*smoothstep(0.25,1.2,z)*uFade*clamp(2.4/(px/uDpr),0.07,1.0)*0.85;
  vSoft=clamp(px/(uDpr*10.0),0.0,1.0);
  vA*=mix(1.0,0.72,vSoft);   // large out-of-focus discs stay soft and quiet
  vCol=mix(uC1,uC2,step(0.78,fract(aSeed.w*37.3)));
  gl_PointSize= z>0.1 && vA>0.002 ? px : 0.0;
  gl_Position=vec4(v.x/uTan.x,v.y/uTan.y,0.0,z);
}