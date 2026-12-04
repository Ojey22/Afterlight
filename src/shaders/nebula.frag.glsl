#version 300 es
precision highp float; precision highp sampler3D;
in vec2 vUv; layout(location=0) out vec4 o; layout(location=1) out vec4 oD;
uniform sampler3D uNoise;
uniform float uFogDist;
uniform float uWhite;   // 1: white-noise ray jitter (photo capture), 0: interleaved gradient noise (live)
// PCG-style integer hash: exact at any resolution (no float precision loss at 4K coordinates)
float hashU(uvec3 v){
  v=v*1664525u+1013904223u; v.x+=v.y*v.z; v.y+=v.z*v.x; v.z+=v.x*v.y;
  v^=v>>16u; v.x+=v.y*v.z; v.y+=v.z*v.x; v.z+=v.x*v.y;
  return float(v.x&0x00ffffffu)/16777216.0;
}

uniform float uTime, uFar, uShadow, uBgAmt, uAccentAmt, uMarble, uHist, uFrame, uDark;
uniform mat3 uPrevRot; uniform vec3 uPrevCam; uniform vec2 uPrevTan; uniform float uReproj;   // last frame's camera (history reprojection)
uniform sampler2D uPrev, uPrevD;
uniform int uSteps, uOct;
uniform vec3 uCam; uniform mat3 uRot; uniform vec2 uTan;
uniform vec3 uG0,uG1,uG2,uG3,uAccent,uHot,uHaze,uBg;
uniform vec3 uH0,uH1,uH2,uH3,uAccent2,uHot2; uniform float uAccentAmt2;
uniform vec3 uPal; // x: camera path s, y: spatial weight, z: env index i0
uniform vec4 uA,uB,uC,uD;
uniform vec3 uLP0,uLC0,uLP1,uLC1; uniform vec4 uLX0,uLX1;
uniform vec4 uBeam0,uBeam1; // pulsar beam axis (xyz) + strength (w)
uniform vec3 uKey;        // key light: the two light slots blended by weight (slot-independent)
uniform vec3 uOff;       // noise-domain offset per environment
uniform vec4 uPlanet; uniform float uDbg;
${GLSL_COMMON}
vec3 grad4(vec3 a,vec3 b,vec3 c,vec3 d,float x){
  x=clamp(x,0.0,1.0)*3.0;
  vec3 r=mix(a,b,clamp(x,0.0,1.0));
  r=mix(r,c,clamp(x-1.0,0.0,1.0));
  return mix(r,d,clamp(x-2.0,0.0,1.0));
}
// palette blend: by camera when parked, by world position while in transit
float palMix(vec3 p){
  float sp=-p.z/${SEG}.0;
  float e=uPal.x+(sp-uPal.x)*uPal.y-uPal.z;
  return smoothstep(0.22,0.78,e);
}
vec3 gradAt(float x,float pm){ return mix(grad4(uG0,uG1,uG2,uG3,x),grad4(uH0,uH1,uH2,uH3,x),pm); }
vec3 grad(float x){ return gradAt(x,0.0); }
float fbm(vec3 p,int oct){
  float a=0.5,s=0.0,n=0.0;
  for(int i=0;i<6;i++){ if(i>=oct) break; s+=a*texture(uNoise,p).r; n+=a; p=ROT*p*2.03+0.131; a*=0.52; }
  return s/n;
}
// Density field. Two nested domain warps give marbled, swirling formations;
// ridged blend gives filaments; a low-frequency mask carves walls and voids;
// a cavity keeps the camera's flight path open for foreground separation.
float field(vec3 p,int oct,bool full,out float n,out float cIdx,out float acc,out float dark){
  vec3 q=(p+uOff)*uA.x; q.y*=uC.x;
  float t=uTime*uD.w;
  vec4 w=texture(uNoise,q*0.27+vec3(0.0,t*0.5,t*0.31));
  // empty-space skip: if even generous detail can't lift this point over the threshold,
  // skip the remaining lookups (the large-scale term alone decides most of space)
  float cav=length(p-uCam);
  float clear=(1.0-smoothstep(uB.w*0.45,uB.w*1.25,cav))*0.85;
  // the planet has swept a clearing in the gas around itself: gas frames it rather than veils it
  if(uPlanet.w>0.0){ float pd=length(p-uPlanet.xyz); clear=max(clear,(1.0-smoothstep(uPlanet.w*1.25,uPlanet.w*2.6,pd))*0.95); }
  float base=0.5+(w.r-0.5)*uD.z*2.2-clear;
  if(base+0.42<uA.z){ n=0.0; cIdx=0.0; acc=0.0; dark=0.0; return 0.0; }
  q+=(w.gba-0.5)*uB.x;
  vec4 w2=vec4(0.5);
  if(full){
    w2=texture(uNoise,q*0.83+vec3(t*0.7,-t*0.4,3.1)); q+=(w2.gba-0.5)*uB.y;
  }
  n=fbm(q,oct);
  // ridged variant → filaments; contrast-stretched because fbm clusters near 0.5
  float r=1.0-abs(n*2.0-1.0);
  float detail=mix((n-0.5)*2.4,(r*r*r-0.35)*1.8,uB.z);
  // large-scale structure decides WHERE gas exists (walls vs. voids);
  // detail only carves its edges — gives opaque cores against real darkness
  float d=base+detail*0.55;
  float flow=sin(dot(q,vec3(2.1,1.3,1.7))*13.0+n*8.0+w2.r*6.0);
  cIdx=clamp(w2.r*0.55+w.a*0.45+(n-0.5)*0.9+flow*uMarble*0.16,0.0,1.0);
  acc=w.a;
  dark=smoothstep(0.52,0.72,w2.b)*smoothstep(0.35,0.6,n);
  return smoothstep(uA.z,uA.z+uA.w,d)*uA.y;
}
void main(){
  vec2 uv=vUv*2.0-1.0;
  vec3 rd=normalize(uRot*vec3(uv.x*uTan.x,uv.y*uTan.y,-1.0));
  vec3 ro=uCam;
  float tEnd=uFar;
  bool hitBody=false;
  if(uPlanet.w>0.0){ vec3 oc=ro-uPlanet.xyz; float b=dot(oc,rd); float c=dot(oc,oc)-uPlanet.w*uPlanet.w; float h=b*b-c; if(h>0.0){ float th=-b-sqrt(h); if(th>0.0 && th<tEnd){ tEnd=th; hitBody=true; } } }
  // interleaved-gradient jitter hides the banding of a low step count
  // interleaved gradient noise, offset per frame along the R2 sequence → history converges
  vec2 jp=gl_FragCoord.xy+uFrame*vec2(5.588238,5.588238*1.3247);
  float jit=uWhite>0.5 ? hashU(uvec3(uvec2(gl_FragCoord.xy),uint(uFrame)))
                       : fract(52.9829189*fract(dot(jp,vec2(0.06711056,0.00583715))));
  const float NEAR=0.6;
  float lr=log(uFar/NEAR), N=float(uSteps);
  vec3 acc=vec3(0.0); float T=1.0; float dS=0.0, dW=0.0;
  float pulseR=mod(uTime*9.0,140.0);
  for(int i=0;i<128;i++){
    if(i>=uSteps) break;
    float t0=NEAR*exp(lr*(float(i)+jit)/N);
    if(t0>tEnd) break;
    float t1=min(NEAR*exp(lr*(float(i)+1.0+jit)/N),tEnd);
    float dt=t1-t0;
    vec3 p=ro+rd*(t0+dt*0.5);
    vec3 v0=uLP0-p; float d0=dot(v0,v0); float a0=uLX0.x*uLX0.x/(uLX0.x*uLX0.x+d0);
    vec3 v1=uLP1-p; float d1=dot(v1,v1); float a1=uLX1.x*uLX1.x/(uLX1.x*uLX1.x+d1);
    // thin interstellar haze — carries the volumetric light shafts
    float r0=uLX0.x*0.32, r1=uLX1.x*0.32;
    vec3 inscat=uLC0*uLX0.y*r0*r0/(r0*r0+d0)+uLC1*uLX1.y*r1*r1/(r1*r1+d1);
    // pulsar: two narrow lighthouse beams sweeping through gas and haze
    vec3 beamL=vec3(0.0);
    if(uBeam0.w>0.0){ float cb=abs(dot(-v0*inversesqrt(d0),uBeam0.xyz)); float R2=uLX0.x*uLX0.x*16.0;
      beamL+=uLC0*(pow(cb,160.0)+pow(cb,22.0)*0.035)*uBeam0.w*R2/(R2+d0)*(1.0-0.9*pow(abs(dot(rd,uBeam0.xyz)),6.0)); }
    if(uBeam1.w>0.0){ float cb=abs(dot(-v1*inversesqrt(d1),uBeam1.xyz)); float R2=uLX1.x*uLX1.x*16.0;
      beamL+=uLC1*(pow(cb,160.0)+pow(cb,22.0)*0.035)*uBeam1.w*R2/(R2+d1)*(1.0-0.9*pow(abs(dot(rd,uBeam1.xyz)),6.0)); }
    inscat+=beamL*1.4;
    acc+=T*dt*uC.w*(uHaze*0.6+inscat);
    T*=exp(-dt*uC.w*0.5);
    float n,ci,am,dk;
    float dens=field(p,uOct,true,n,ci,am,dk);
    if(dens>0.003){
      vec3 kv=uKey-p; float kd2=dot(kv,kv);
      float sh0=exp(-dens*1.6); // free self-occlusion fallback (LOW tier)
      if(uShadow>0.5){ float n2,c2,a2,k2; float occ=field(p+kv*inversesqrt(kd2)*6.0,2,false,n2,c2,a2,k2); sh0=exp(-occ*2.2); }
      float rad=1.0-clamp(sqrt(kd2)/uD.y,0.0,1.0);
      float pm=palMix(p);
      vec3 base=gradAt(mix(ci,rad,uD.x),pm);
      base=mix(base,mix(uAccent,uAccent2,pm),smoothstep(0.69,0.75,am)*mix(uAccentAmt,uAccentAmt2,pm)*smoothstep(0.3,0.6,n));
      float hot=smoothstep(0.56,0.92,n);
      vec3 lit=(uLC0*a0+uLC1*a1)*sh0+beamL*0.8;   // both lights shadowed alike
      // emission + directional light; dark-nebula regions absorb but barely glow
      vec3 hc=mix(uHot,uHot2,pm);
      vec3 Ls=base*(uC.y+2.6*lit)+hc*(lit*0.6+uC.y*0.3)*hot*hot;
      Ls*=mix(1.0,0.06,dk*uDark);
      dens*=1.0+dk*uDark*0.8;
      // light echo: an expanding shell of starlight illuminating the gas it crosses
      float e0=exp(-pow((sqrt(d0)-pulseR)/3.5,2.0)), e1=exp(-pow((sqrt(d1)-pulseR)/3.5,2.0));
      Ls+=hc*(uLX0.z*e0+uLX1.z*e1)*(1.0-pulseR/140.0)*3.0;
      // atmospheric perspective: distant gas loses contrast and sinks into the haze tone
      float tt=t0+dt*0.5;
      Ls=mix(uHaze*0.35+uBg,Ls,exp(-tt/uFogDist));
      float a=1.0-exp(-dens*dt*uC.z);
      acc+=T*a*Ls;
      dS+=T*a*tt; dW+=T*a;        // where along the ray this pixel's gas light comes from
      T*=1.0-a;
      if(T<0.015) break;
    }
  }
  // far field: faint nebulosity beyond the march distance gives an infinite backdrop
  float bn=texture(uNoise,rd*0.62+vec3(7.3,1.1,2.9)).r;
  float bn2=texture(uNoise,rd*1.9+vec3(1.0,5.0,3.0)).r;
  float bm=smoothstep(0.35,1.0,bn*0.6+bn2*0.4);
  vec3 bg=uBg+grad(bn2*0.55)*bm*bm*uBgAmt*0.22;
  if(!hitBody) acc+=T*bg;   // the far backdrop lies behind the planet
  o=vec4(acc,T);
  float gd=dW>1e-4 ? dS/dW : uFar;
  oD=vec4(dW>1e-4 ? gd/uFar : 1.0, dW, 0.0, 1.0);   // normalised depth of the gas, its coverage
  if(uHist>0.0){
    if(uReproj>0.5){
      // temporal accumulation that survives camera motion: find where this pixel's gas was on screen
      // last frame (empty sky reprojects by direction alone), then reject history that was occluded,
      // off screen, or wildly brighter than what we see now
      bool far=gd>uFar*0.98; vec3 X=ro+rd*gd;
      vec3 lp=transpose(uPrevRot)*(far ? rd : X-uPrevCam);
      float w=uHist; vec2 puv=vUv;
      if(lp.z<-1e-4) puv=(lp.xy/(-lp.z))/uPrevTan*0.5+0.5; else w=0.0;
      w*=step(0.0,puv.x)*step(puv.x,1.0)*step(0.0,puv.y)*step(puv.y,1.0);
      vec4 pD=texture(uPrevD,puv), ph=texture(uPrev,puv);
      if(!far && pD.x<0.98){ float ex=length(X-uPrevCam); w*=1.0-smoothstep(0.12,0.4,abs(pD.x*uFar-ex)/max(ex,1.0)); }
      float lc=dot(acc,vec3(0.3,0.5,0.2)), lh=dot(ph.rgb,vec3(0.3,0.5,0.2));
      w*=1.0-0.6*smoothstep(1.8,4.0,(lh+0.01)/(lc+0.01));
      o=mix(o,ph,w); oD=mix(oD,pD,w);
    } else { o=mix(o,texture(uPrev,vUv),uHist); oD=mix(oD,texture(uPrevD,vUv),uHist); }
  }
  if(uDbg>0.5) o=vec4(vec3(1.0-T),T);
}