#version 300 es
precision highp float; in vec2 vUv; out vec4 o;
uniform sampler2D uSrc, uSrcD; uniform vec2 uTexel;
void main(){
  vec3 c=vec3(0.0);
  // the gas depth rides along in alpha: the bloom blur turns it into a smooth depth field for free
  float d=0.25*(texture(uSrcD,vUv+uTexel*vec2(-1,-1)).r+texture(uSrcD,vUv+uTexel*vec2(1,-1)).r+texture(uSrcD,vUv+uTexel*vec2(-1,1)).r+texture(uSrcD,vUv+uTexel*vec2(1,1)).r);
  c+=texture(uSrc,vUv+uTexel*vec2(-1,-1)).rgb; c+=texture(uSrc,vUv+uTexel*vec2(1,-1)).rgb;
  c+=texture(uSrc,vUv+uTexel*vec2(-1,1)).rgb;  c+=texture(uSrc,vUv+uTexel*vec2(1,1)).rgb;
  c*=0.25;
  float l=dot(c,vec3(0.2126,0.7152,0.0722));
  float k=smoothstep(0.35,1.6,l);
  o=vec4(c*k,d);
}