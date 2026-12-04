#version 300 es
precision highp float; in vec3 vCol; in float vA; out vec4 o;
void main(){ vec2 c=gl_PointCoord*2.0-1.0; float r2=dot(c,c); float a=exp(-r2*3.2)*vA; if(a<0.002) discard; o=vec4(vCol*a,1.0); }