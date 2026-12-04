#version 300 es
precision highp float; in vec2 vUv; out vec4 o;
uniform sampler2D uSrc; uniform vec2 uDir;
void main(){
  vec4 c=texture(uSrc,vUv)*0.2270270;
  c+=(texture(uSrc,vUv+uDir*1.3846154)+texture(uSrc,vUv-uDir*1.3846154))*0.3162162;
  c+=(texture(uSrc,vUv+uDir*3.2307692)+texture(uSrc,vUv-uDir*3.2307692))*0.0702703;
  o=c;
}