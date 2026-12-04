#version 300 es
precision highp float; in vec3 vCol; in float vA; in float vSoft; out vec4 o;
void main(){
  vec2 c=gl_PointCoord*2.0-1.0; float d=length(c);
  float disc=smoothstep(1.0,1.0-mix(0.9,0.42,vSoft),d);
  float ring=mix(1.0,0.9+0.12*smoothstep(0.6,0.95,d),vSoft);   // a hint of a lens rim, not a soap bubble
  float a=disc*ring*vA; if(a<0.002) discard;
  o=vec4(vCol*a,1.0);
}