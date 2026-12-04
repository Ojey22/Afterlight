#version 300 es
precision highp float; precision highp sampler3D;
in vec2 vUv; out vec4 o;
uniform sampler2D uNeb,uBloom,uNebD; uniform sampler3D uNoise; uniform float uFlatD;
uniform vec2 uRes,uNebTexel;
uniform float uTime,uExposure,uBloomAmt,uSat,uGrain,uFade;
uniform vec3 uLift;
uniform vec4 uGrade;   // photo grading: exposure multiplier, contrast, saturation, temperature
uniform vec2 uLook;    // x: vignette strength, y: grain multiplier
uniform vec3 uCam; uniform mat3 uRot; uniform vec2 uTan;
uniform vec3 uLP0,uLC0,uLP1,uLC1; uniform vec4 uLX0,uLX1;
uniform vec4 uPlanet; uniform vec3 uPlanetLP,uPlanetLC; uniform float uPlanetVis, uPlanetFog, uMarchFar;
uniform float uShipVis, uAstroVis;
uniform vec4 uShip; uniform float uShipK; uniform mat3 uShipRot; uniform float uRing; uniform vec3 uShipRim;
uniform vec4 uAstro; uniform float uAstroK; uniform mat3 uAstroRot; uniform vec3 uAstroRim,uAstroKey;
uniform vec4 uMA,uMB;
uniform vec3 uHaze; uniform float uDbg;
uniform vec4 uDet; uniform vec3 uDetTint; uniform vec3 uOff;
uniform vec4 uAudio;  // x: glow (bass), y: light (mid), z: motes (treble)
uniform vec4 uSwirl;  // marbled flow: amount, world scale, warp strength, filament density
uniform vec3 uSwirlTint;
uniform vec4 uSky;    // dense faint starfield: tint (rgb), amount
uniform vec4 uGal[8];  // 4 galaxies: [dir.xyz, size] and [axis.xyz, axis ratio]
uniform vec4 uLens;   // xy: core on screen (uv), z: Einstein radius (screen heights), w: strength
uniform vec3 uGain;   // highlight tint (split-toning)
${GLSL_COMMON}
float hash(vec2 p){ p=fract(p*vec2(443.897,441.423)); p+=dot(p,p.yx+19.19); return fract((p.x+p.y)*p.x); }
// PCG-style integer hash: exact at any resolution (no float precision loss at 4K coordinates)
float hashU(uvec3 v){
  v=v*1664525u+1013904223u; v.x+=v.y*v.z; v.y+=v.z*v.x; v.z+=v.x*v.y;
  v^=v>>16u; v.x+=v.y*v.z; v.y+=v.z*v.x; v.z+=v.x*v.y;
  return float(v.x&0x00ffffffu)/16777216.0;
}
uniform float uSeed;
float sdBox(vec3 p,vec3 b){ vec3 q=abs(p)-b; return length(max(q,0.0))+min(max(q.x,max(q.y,q.z)),0.0); }
float sdCyl(vec3 p,float r,float h){ vec2 d=abs(vec2(length(p.xy),p.z))-vec2(r,h); return min(max(d.x,d.y),0.0)+length(max(d,0.0)); }
float sdCap(vec3 p,vec3 a,vec3 b,float r){ vec3 pa=p-a,ba=b-a; float h=clamp(dot(pa,ba)/dot(ba,ba),0.0,1.0); return length(pa-ba*h)-r; }
// ======================= MODELS: survey vessel AF-07 and EVA suits =======================
// Signed-distance models with per-part materials. Each part group is culled by its own
// bounding box; fine parts (bracing, antennas, fingers, fabric folds) are evaluated only when
// the model is large enough on screen to resolve them (uObjLod).
#define M_FABRIC 1.0
#define M_SHELL 2.0
#define M_METAL 3.0
#define M_RUBBER 4.0
#define M_VISOR 5.0
#define M_ACCENT 6.0
#define M_COMPOSITE 7.0
#define M_LED 8.0
#define M_HULL 9.0
#define M_MLI 10.0
#define M_RADIATOR 11.0
#define M_GLASS 12.0
#define M_NOZZLE 13.0
#define M_TRUSS 14.0
#define M_TILE 15.0
#define M_LAMP 16.0
#define M_PIPE 17.0
#define M_RING 18.0
#define M_LEDAMBER 19.0
const float TAU=6.2831853, PI=3.14159265;
uniform vec3 uJA[12], uJB[12];   // suit joints in body space (shoulder, elbow, wrist ×2, hip, knee, ankle ×2)
uniform vec4 uObjLod;            // 1 = full detail: x ship, y free astronaut, z EVA astronaut
uniform vec4 uEva; uniform float uEvaK; uniform mat3 uEvaRot; uniform float uEvaVis;
uniform vec3 uEnvLo, uEnvHi, uEnvAcc;   // scene chroma for reflections (intensity comes from the gas around)

float sdRBox(vec3 p,vec3 b,float r){ return sdBox(p,b-r)-r; }
float smin(float a,float b,float k){ float h=clamp(0.5+0.5*(b-a)/k,0.0,1.0); return mix(b,a,h)-k*h*(1.0-h); }
void U(inout vec2 r,float d,float m){ if(d<r.x) r=vec2(d,m); }
float sdRCylZ(vec3 p,float r,float h,float b){ vec2 d=vec2(length(p.xy)-r+b,abs(p.z)-h+b); return min(max(d.x,d.y),0.0)+length(max(d,0.0))-b; }
float sdRCylY(vec3 p,float r,float h,float b){ return sdRCylZ(p.xzy,r,h,b); }
float sdEll(vec3 p,vec3 r){ float k0=length(p/r), k1=length(p/(r*r)); return k0*(k0-1.0)/max(k1,1e-6); }
float sdTorusAx(vec3 q,vec3 ax,float R,float r){ float h=dot(q,ax); return length(vec2(length(q-ax*h)-R,h))-r; }
float sdSeg2(vec2 p,vec2 a,vec2 b){ vec2 pa=p-a,ba=b-a; float h=clamp(dot(pa,ba)/dot(ba,ba),0.0,1.0); return length(pa-ba*h); }
float sdConeZ(vec3 p,float h,float r1,float r2){ // capped cone along z: radius r1 at z=-h, r2 at z=+h
  vec2 q=vec2(length(p.xy),p.z), k1=vec2(r2,h), k2=vec2(r2-r1,2.0*h);
  vec2 ca=vec2(q.x-min(q.x,(q.y<0.0)?r1:r2),abs(q.y)-h);
  vec2 cb=q-k1+k2*clamp(dot(k1-q,k2)/dot(k2,k2),0.0,1.0);
  float s=(cb.x<0.0&&ca.y<0.0)?-1.0:1.0; return s*sqrt(min(dot(ca,ca),dot(cb,cb))); }
// tapered limb segment; returns (distance, position along the segment). Fabric gathers into folds
// near the joints, the way a pressurised suit bunches at elbows and knees.
vec2 limb(vec3 p,vec3 a,vec3 b,float ra,float rb,float folds){
  vec3 ba=b-a, pa=p-a; float L2=dot(ba,ba), h=clamp(dot(pa,ba)/L2,0.0,1.0);
  float d=length(pa-ba*h)-mix(ra,rb,h);
  if(folds>0.0){ float L=sqrt(L2), bunch=smoothstep(0.55,1.0,h)+0.5*smoothstep(0.3,0.0,h);
    d-=folds*(0.5+0.5*sin(h*L*48.0))*(0.3+bunch); }
  return vec2(d,h);
}

// ------------------------------------------------------------------ survey vessel AF-07
// Local units; bow toward +z. About 8 units long (≈53 m beside a 1.8 m astronaut).
vec2 shipMap(vec3 p,bool fine){
  vec2 r=vec2(1e9,0.0);
  // pressure hull + observation module with a band of recessed, framed windows
  if(sdBox(p-vec3(0.0,0.0,2.6),vec3(0.9,0.9,1.55))<r.x){
    float hull=sdRCylZ(p-vec3(0.0,0.0,2.05),0.62,0.88,0.14);
    vec3 q=p-vec3(0.0,0.02,3.25);
    float bulb=sdEll(q,vec3(0.66,0.60,0.80));
    float d=smin(hull,bulb,0.12);
    float len=max(length(q),1e-4), lat=asin(clamp(q.y/len,-1.0,1.0)), lon=atan(q.x,q.z);
    float pane=max(max(abs(lat-0.2)-0.15,abs(fract(lon/0.4+0.5)-0.5)*0.4-0.15),abs(lon)-1.2)*0.66;
    d=max(d,-max(pane,-bulb-0.045));                      // windows sit 4.5 cm behind their frames
    U(r,d,(pane<0.0&&bulb<-0.015)?M_GLASS:M_HULL);
    U(r,sdRCylY(p-vec3(0.0,0.64,2.45),0.15,0.05,0.015),M_METAL);        // docking port
    U(r,sdRCylZ(p-vec3(0.0,0.0,1.2),0.665,0.07,0.02),M_TILE);           // thermal band at the truss joint
    if(fine){
      vec3 rq=vec3(abs(p.x),abs(p.y),p.z-2.8);
      U(r,sdRBox(rq-vec3(0.43,0.43,0.0),vec3(0.06,0.06,0.07),0.015),M_COMPOSITE);   // RCS quads
      U(r,sdCap(p,vec3(0.0,-0.5,3.05),vec3(0.0,-0.92,3.42),0.035),M_TRUSS);        // sensor boom
      U(r,length(p-vec3(0.0,-0.98,3.48))-0.1,M_COMPOSITE);                          // instrument head
      U(r,length(p-vec3(0.0,-0.98,3.585))-0.035,M_GLASS);                           // its aperture
      U(r,sdCap(p,vec3(0.18,0.52,3.35),vec3(0.3,1.12,3.62),0.009),M_METAL);          // whip antennas
      U(r,sdCap(p,vec3(-0.18,0.52,3.35),vec3(-0.28,0.98,3.78),0.009),M_METAL);
      U(r,length(p-vec3(0.0,0.645,3.3))-0.025,M_LED);                               // bow beacon housing
      // tether from the docking-port anchor to the EVA suit's waist, with a gentle sag
      U(r,sdCap(p,vec3(0.06,0.66,2.38),vec3(0.07,0.66,2.12),0.004),M_ACCENT);
      U(r,sdCap(p,vec3(0.07,0.66,2.12),vec3(0.08,0.755,1.88),0.004),M_ACCENT);
    }
  }
  // high-gain dish on its boom
  if(sdBox(p-vec3(0.0,1.25,1.4),vec3(0.72,0.72,0.72))<r.x){
    U(r,sdCap(p,vec3(0.0,0.6,1.55),vec3(0.0,1.18,1.42),0.04),M_TRUSS);
    vec3 dp=p-vec3(0.0,1.5,1.35);
    vec3 dq=vec3(dp.x,dp.y*0.83+dp.z*0.56,-dp.y*0.56+dp.z*0.83);
    U(r,max(abs(length(dq-vec3(0.0,0.62,0.0))-0.62)-0.012,dq.y-0.17),M_HULL);
    U(r,sdCap(dq,vec3(0.0),vec3(0.0,0.42,0.0),0.018),M_METAL);
    U(r,length(dq-vec3(0.0,0.44,0.0))-0.035,M_COMPOSITE);                   // feed horn
  }
  // rotating habitat ring: eight modules with collars, four spokes, a bearing hub
  { vec3 rp=p-vec3(0.0,0.0,0.3); float rr=length(rp.xy);
    if(max(abs(rr-1.15)-1.05,abs(rp.z)-0.35)<r.x){
      float a=atan(rp.y,rp.x)+uRing;
      vec2 cs=vec2(rr-1.95,rp.z);
      U(r,length(max(abs(cs)-vec2(0.13,0.19),0.0))-0.05,M_RING);
      float seg=mod(a+TAU/16.0,TAU/8.0)-TAU/16.0;
      U(r,max(abs(seg*rr)-0.05,length(max(abs(cs)-vec2(0.15,0.21),0.0))-0.06),M_METAL);
      float sa=mod(a+TAU/8.0,TAU/4.0)-TAU/8.0; vec2 sq=vec2(cos(sa),sin(sa))*rr;
      U(r,sdCap(vec3(sq,rp.z),vec3(0.42,0.0,0.0),vec3(1.8,0.0,0.0),0.055),M_TRUSS);
      U(r,sdRCylZ(rp,0.42,0.2,0.05),M_METAL);
    }
  }
  // open spine truss: four longerons, X-bracing on every face, a propellant line inside
  if(sdBox(p-vec3(0.0,0.0,-0.7),vec3(0.36,0.36,1.9))<r.x){
    vec2 a2=abs(p.xy); float zc=abs(p.z+0.7)-1.85;
    float t=max(length(a2-vec2(0.28))-0.04,zc);
    if(fine){
      float bay=0.5, zz=mod(p.z+2.55,bay)-bay*0.5;
      float dx=min(sdSeg2(vec2(p.y,zz),vec2(-0.28,-0.25),vec2(0.28,0.25)),sdSeg2(vec2(p.y,zz),vec2(0.28,-0.25),vec2(-0.28,0.25)));
      float dy=min(sdSeg2(vec2(p.x,zz),vec2(-0.28,-0.25),vec2(0.28,0.25)),sdSeg2(vec2(p.x,zz),vec2(0.28,-0.25),vec2(-0.28,0.25)));
      t=min(t,max(min(length(vec2(dx,a2.x-0.28))-0.017,length(vec2(dy,a2.y-0.28))-0.017),zc));
    }
    U(r,t,M_TRUSS);
    U(r,max(length(p.xy)-0.09,zc),M_PIPE);
  }
  // four propellant tanks in gold multilayer insulation
  { vec3 tq=vec3(abs(p.x),abs(p.y),p.z+1.25);
    if(sdBox(tq-vec3(0.5,0.5,0.0),vec3(0.5))<r.x){
      U(r,length(tq-vec3(0.5,0.5,0.0))-0.4,M_MLI);
      U(r,sdCap(tq,vec3(0.24,0.24,0.0),vec3(0.36,0.36,0.0),0.03),M_TRUSS);
    }
  }
  // radiator panels with copper heat pipes, on a spar
  { vec3 rq=vec3(abs(p.x),p.y,p.z+1.45);
    if(sdBox(rq-vec3(1.6,0.0,0.0),vec3(1.12,0.1,1.05))<r.x){
      U(r,sdBox(rq-vec3(0.45,0.0,0.0),vec3(0.12,0.03,0.08)),M_METAL);
      U(r,sdRBox(rq-vec3(1.65,0.0,0.0),vec3(1.05,0.014,0.95),0.01),M_RADIATOR);
      U(r,max(length(vec2(rq.y,rq.z+0.95))-0.03,abs(rq.x-1.6)-1.1),M_TRUSS);
      if(fine){ float zr=mod(rq.z+0.95,0.19)-0.095; U(r,max(length(vec2(rq.y,zr))-0.017,abs(rq.x-1.65)-1.02),M_PIPE); }
    }
  }
  // shadow shield, finned engine block, three bell nozzles
  if(sdBox(p-vec3(0.0,0.0,-3.3),vec3(0.85,0.85,0.72))<r.x){
    U(r,sdConeZ(p-vec3(0.0,0.0,-2.7),0.14,0.8,0.42),M_TILE);
    U(r,sdRCylZ(p-vec3(0.0,0.0,-3.08),0.5,0.26,0.06),M_NOZZLE);
    if(fine){ float fa=atan(p.y,p.x), fs=mod(fa,TAU/12.0)-TAU/24.0; vec2 fq=vec2(cos(fs),sin(fs))*length(p.xy);
      U(r,sdBox(vec3(fq.x-0.55,fq.y,p.z+3.08),vec3(0.08,0.008,0.2)),M_METAL); }
    for(int k=0;k<3;k++){
      float an=float(k)*TAU/3.0+1.5708; vec3 nq=p-vec3(cos(an)*0.26,sin(an)*0.26,-3.34);
      float hz=clamp(-nq.z/0.55,0.0,1.0), rad=0.09+0.13*pow(hz,1.5);
      U(r,max(abs(length(nq.xy)-rad)-0.014,max(nq.z,-nq.z-0.55))*0.8,M_NOZZLE);
    }
  }
  return r;
}

// ------------------------------------------------------------------ EVA suit
// Body space: +y up, +z where the visor faces, +x the suit's right. ~1.85 units tall.
vec3 Jt(int s,int i){ return s==0?uJA[i]:uJB[i]; }
vec2 glove(vec3 p,vec3 e,vec3 w,float sg,bool fine){
  vec3 fa=normalize(w-e), ref=abs(fa.y)<0.9?vec3(0.0,1.0,0.0):vec3(0.0,0.0,1.0);
  vec3 sv=normalize(cross(fa,ref))*sg, pn=cross(sv,fa)*sg;
  vec3 q=p-w; vec3 hl=vec3(dot(q,sv),dot(q,pn),dot(q,fa));
  vec2 r=vec2(1e9,0.0);
  U(r,limb(p,w-fa*0.012,w+fa*0.035,0.054,0.05,0.0).x,M_FABRIC);                       // gauntlet
  if(!fine){ U(r,sdRBox(hl-vec3(0.0,-0.004,0.095),vec3(0.037,0.019,0.07),0.017),M_FABRIC); return r; }
  U(r,sdRBox(hl-vec3(0.0,0.0,0.075),vec3(0.036,0.018,0.042),0.016),M_FABRIC);          // back of the hand
  for(int i=0;i<4;i++){ float x=-0.024+float(i)*0.016;                                 // fingers, gently curled
    U(r,sdCap(hl,vec3(x,-0.002,0.112),vec3(x,-0.016,0.15-abs(x)*0.6),0.0095),M_FABRIC); }
  U(r,sdCap(hl,vec3(0.034,-0.006,0.055),vec3(0.046,-0.026,0.092),0.011),M_RUBBER);      // thumb
  return r;
}
vec2 astroMap(vec3 p,int s,bool fine){
  vec2 r=vec2(1e9,0.0);
  // helmet: shell, gold visor behind a metal rim, comms modules, lamps, camera, antenna
  vec3 hq=p-vec3(0.0,0.745,0.035);   // the helmet bubble seats inside the neck ring, on the torso (no exposed neck)
  if(length(hq)-0.25<r.x){
    U(r,sdEll(hq,vec3(0.152,0.168,0.162)),M_SHELL);
    float len=max(length(hq),1e-4), lat=asin(clamp(hq.y/len,-1.0,1.0)), lon=atan(hq.x,hq.z);
    vec2 dd=abs(vec2(lon,lat+0.04))-vec2(1.22,0.56)+0.3;
    float reg=(length(max(dd,0.0))+min(max(dd.x,dd.y),0.0)-0.3)*0.165;
    U(r,max(sdEll(hq,vec3(0.163,0.179,0.176)),reg),M_VISOR);
    U(r,max(abs(reg)-0.008,abs(sdEll(hq,vec3(0.161,0.177,0.173)))-0.013),M_METAL);
    vec3 sq=vec3(abs(hq.x),hq.y,hq.z);
    U(r,sdRBox(sq-vec3(0.152,0.0,-0.02),vec3(0.022,0.042,0.048),0.012),M_COMPOSITE);
    if(fine){
      U(r,sdRCylZ(sq-vec3(0.122,0.122,0.07),0.021,0.026,0.006),M_METAL);
      U(r,length(sq-vec3(0.122,0.122,0.094))-0.017,M_LAMP);
      U(r,sdCap(hq,vec3(-0.168,0.035,-0.04),vec3(-0.19,0.19,-0.11),0.004),M_METAL);
      U(r,sdRBox(hq-vec3(0.0,0.168,0.03),vec3(0.03,0.016,0.04),0.008),M_COMPOSITE);
    }
  }
  // torso: hard upper torso up to the shoulders, neck collar + ring the helmet locks into, chest control module,
  // waist bearing, fabric waist
  if(sdBox(p-vec3(0.0,0.25,-0.06),vec3(0.36,0.5,0.4))<r.x){
    U(r,sdRBox(p-vec3(0.0,0.39,0.0),vec3(0.215,0.2,0.14),0.09),M_SHELL);
    U(r,sdRCylY(p-vec3(0.0,0.585,0.02),0.124,0.035,0.012),M_SHELL);
    U(r,sdTorusAx(p-vec3(0.0,0.606,0.02),vec3(0.0,1.0,0.0),0.122,0.022),M_METAL);
    U(r,sdRBox(p-vec3(0.0,0.29,0.155),vec3(0.105,0.05,0.045),0.016),M_COMPOSITE);
    U(r,limb(p,vec3(0.0,0.2,0.0),vec3(0.0,-0.04,0.0),0.166,0.156,fine?0.006:0.0).x,M_FABRIC);
    U(r,sdTorusAx(p-vec3(0.0,0.205,0.0),vec3(0.0,1.0,0.0),0.176,0.017),M_METAL);
    U(r,sdRBox(p-vec3(0.0,-0.1,0.0),vec3(0.17,0.085,0.125),0.07),M_FABRIC);
    // life-support backpack: casing, comms housing, twin O2 bottles, thruster pack
    vec3 bq=p-vec3(0.0,0.38,-0.25); vec3 tq=vec3(abs(bq.x),bq.y,bq.z);
    U(r,sdRBox(bq,vec3(0.19,0.255,0.095),0.03),M_SHELL);
    U(r,sdRBox(bq-vec3(0.0,0.285,0.0),vec3(0.16,0.035,0.08),0.015),M_COMPOSITE);
    U(r,limb(tq,vec3(0.13,-0.17,-0.115),vec3(0.13,0.15,-0.115),0.05,0.05,0.0).x,M_METAL);
    U(r,sdRBox(bq-vec3(0.0,-0.3,0.0),vec3(0.17,0.045,0.085),0.015),M_COMPOSITE);
    if(fine){
      U(r,sdTorusAx(tq-vec3(0.13,0.08,-0.115),vec3(0.0,1.0,0.0),0.05,0.006),M_ACCENT);     // bottle bands
      U(r,sdTorusAx(tq-vec3(0.13,-0.08,-0.115),vec3(0.0,1.0,0.0),0.05,0.006),M_ACCENT);
      U(r,sdRCylZ(tq-vec3(0.085,-0.215,-0.11),0.028,0.022,0.006),M_METAL);                  // regulators
      U(r,length(tq-vec3(0.085,-0.215,-0.135))-0.012,M_COMPOSITE);                          // valve knobs
      U(r,sdRCylY(tq-vec3(0.155,-0.35,0.065),0.012,0.013,0.003),M_METAL);                   // thruster nozzles
      U(r,sdCap(bq,vec3(0.13,0.31,-0.02),vec3(0.17,0.5,-0.08),0.005),M_METAL);              // antenna
      U(r,length(bq-vec3(-0.12,0.285,-0.082))-0.007,M_LEDAMBER);                            // status light
      // umbilicals: backpack → chest connectors
      vec3 hp=vec3(abs(p.x),p.y,p.z);
      U(r,sdCap(hp,vec3(0.17,0.33,-0.17),vec3(0.245,0.29,0.03),0.013),M_RUBBER);
      U(r,sdCap(hp,vec3(0.245,0.29,0.03),vec3(0.105,0.27,0.19),0.013),M_RUBBER);
      U(r,sdTorusAx(hp-vec3(0.105,0.27,0.19),vec3(-0.96,0.0,0.29),0.017,0.006),M_METAL);
      U(r,sdRCylZ(hp-vec3(0.07,0.17,0.15),0.018,0.012,0.004),M_METAL);
      U(r,length(p-vec3(-0.05,0.315,0.203))-0.006,M_LED);                                  // DCM indicators
      U(r,length(p-vec3(-0.03,0.315,0.203))-0.006,M_LEDAMBER);
    }
  }
  // limbs: arms with gloves, legs with knee pads and boots
  for(int side=0;side<2;side++){
    int o=side*3, h=6+side*3; float sg=side==0?1.0:-1.0;
    vec3 S=Jt(s,o), E=Jt(s,o+1), Wr=Jt(s,o+2), Hp=Jt(s,h), K=Jt(s,h+1), A=Jt(s,h+2);
    if(length(p-E)-0.5<r.x){
      vec2 ua=limb(p,S,E,0.071,0.06,fine?0.005:0.0);
      U(r,ua.x,(ua.y>0.32&&ua.y<0.44)?M_ACCENT:M_FABRIC);                                  // identification stripe
      U(r,sdEll(p-S-vec3(sg*0.01,0.025,0.0),vec3(0.09,0.075,0.085)),M_SHELL);              // shoulder cap
      U(r,limb(p,E,Wr,0.058,0.05,fine?0.004:0.0).x,M_FABRIC);
      U(r,sdTorusAx(p-Wr,normalize(Wr-E),0.05,0.014),M_METAL);                              // wrist disconnect
      vec2 g=glove(p,E,Wr,sg,fine); if(g.x<r.x) r=g;
    }
    if(length(p-K)-0.72<r.x){
      U(r,limb(p,Hp,K,0.09,0.073,fine?0.006:0.0).x,M_FABRIC);
      vec2 sh=limb(p,K,A,0.07,0.061,fine?0.005:0.0);
      U(r,sh.x,(sh.y>0.42&&sh.y<0.52)?M_ACCENT:M_FABRIC);
      vec3 kf=normalize((K-Hp)+(K-A)+vec3(0.0,0.0,1e-3));
      U(r,sdEll(p-K-kf*0.052,vec3(0.058,0.064,0.032)),M_SHELL);                             // knee pad
      vec3 up=normalize(K-A), fw=normalize(vec3(0.0,0.0,1.0)-up*up.z), sv=cross(up,fw);
      vec3 fq=p-A; vec3 fl=vec3(dot(fq,sv),dot(fq,up),dot(fq,fw));
      U(r,sdTorusAx(fq-up*0.02,up,0.06,0.013),M_METAL);                                     // boot ring
      U(r,sdRBox(fl-vec3(0.0,-0.045,0.03),vec3(0.056,0.062,0.105),0.034),M_SHELL);          // boot
      U(r,sdRBox(fl-vec3(0.0,-0.112,0.036),vec3(0.059,0.015,0.116),0.01),M_RUBBER);         // sole
    }
  }
  return r;
}
vec2 objMap(int id,vec3 p,bool fine){ return id==0?shipMap(p,fine):astroMap(p,id==1?0:1,fine); }
bool objFine(int id){ return (id==0?uObjLod.x:id==1?uObjLod.y:uObjLod.z)>0.5; }
vec3 objNrm(int id,vec3 p,float e){ const vec2 k=vec2(1.0,-1.0); bool f=objFine(id);
  return normalize(k.xyy*objMap(id,p+k.xyy*e,f).x+k.yyx*objMap(id,p+k.yyx*e,f).x+k.yxy*objMap(id,p+k.yxy*e,f).x+k.xxx*objMap(id,p+k.xxx*e,f).x); }
// sphere-trace inside the bounding sphere; near-miss rays give fractional coverage (free edge AA)
float traceObj(int id,vec4 S,mat3 Rm,float K,vec3 rd,float pix,out vec3 lp,out float tW,out vec3 rl){
  lp=vec3(0.0); tW=0.0; rl=transpose(Rm)*rd;
  vec3 oc=uCam-S.xyz; float b=dot(oc,rd), c=dot(oc,oc)-S.w*S.w, h=b*b-c;
  if(h<=0.0) return 0.0;
  float t=max(-b-sqrt(h),0.0)/K, tmax=(-b+sqrt(h))/K;
  vec3 ro=transpose(Rm)*(uCam-S.xyz)/K; bool f=objFine(id);
  float best=1e9, bestT=t;
  for(int i=0;i<96;i++){
    float d=objMap(id,ro+rl*t,f).x, ratio=d/max(t,1e-3);
    if(ratio<best){ best=ratio; bestT=t; }
    if(d<0.0003*t) break;
    t+=d*0.85; if(t>tmax) break;
  }
  float cov=1.0-smoothstep(0.0,pix*1.2,best);
  if(cov>0.0){ lp=ro+rl*bestT; tW=bestT*K; }
  return cov;
}
float objShadow(int id,vec3 ro,vec3 ld,float sc){
  float res=1.0, t=0.02*sc;
  for(int i=0;i<20;i++){ float h=objMap(id,ro+ld*t,false).x; res=min(res,8.0*h/t); t+=clamp(h,0.015*sc,0.35*sc); if(res<0.02||t>4.0*sc) break; }
  return clamp(res,0.0,1.0);
}
float objAO(int id,vec3 p,vec3 n,float sc){ float o=0.0,w=1.0;
  for(int i=1;i<=4;i++){ float hh=sc*float(i)*0.25; o+=w*(hh-objMap(id,p+n*hh,false).x); w*=0.62; }
  return clamp(1.0-o*1.9/sc,0.0,1.0); }
float h21(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
// seven-segment glyphs for the hull marking: bits a..g = 1,2,4,8,16,32,64
float seg7(vec2 u,int code){
  float d=1e9; vec2 q;
  if((code&1)>0)  d=min(d,sdBox(vec3(u-vec2(0.5,1.5),0.0),vec3(0.36,0.07,1.0)));
  if((code&2)>0)  d=min(d,sdBox(vec3(u-vec2(0.88,1.12),0.0),vec3(0.07,0.32,1.0)));
  if((code&4)>0)  d=min(d,sdBox(vec3(u-vec2(0.88,0.38),0.0),vec3(0.07,0.32,1.0)));
  if((code&8)>0)  d=min(d,sdBox(vec3(u-vec2(0.5,0.0),0.0),vec3(0.36,0.07,1.0)));
  if((code&16)>0) d=min(d,sdBox(vec3(u-vec2(0.12,0.38),0.0),vec3(0.07,0.32,1.0)));
  if((code&32)>0) d=min(d,sdBox(vec3(u-vec2(0.12,1.12),0.0),vec3(0.07,0.32,1.0)));
  if((code&64)>0) d=min(d,sdBox(vec3(u-vec2(0.5,0.75),0.0),vec3(0.36,0.07,1.0)));
  return d;
}
// the nebula as seen from the model: chroma from the scene palette, brightness from the gas around it
vec3 envCol(vec3 d,float rough,vec3 local){
  float n1=texture(uNoise,d*0.45+vec3(0.31,0.72,0.13)).g, n2=texture(uNoise,d*1.4+vec3(0.6,0.2,0.9)).b;
  float n=mix(n1,n1*0.55+n2*0.45,1.0-rough);
  float lum=max(dot(local,vec3(0.2126,0.7152,0.0722)),0.02);
  vec3 c=mix(uEnvLo*0.35,uEnvHi*1.5,smoothstep(0.25,0.8,n));
  c=mix(c,uEnvAcc*1.4,smoothstep(0.62,0.82,n2)*0.5*(1.0-0.5*rough));
  return mix(c*lum,local,0.35);
}
vec3 localNeb(vec2 uv){
  vec3 a=vec3(0.0); vec2 asp=vec2(uRes.y/uRes.x,1.0);
  for(int k=0;k<6;k++){ float an=float(k)*1.0472+0.4; vec2 o=vec2(cos(an),sin(an))*asp;
    a+=texture(uNeb,uv+o*0.06).rgb+texture(uNeb,uv+o*0.15).rgb*0.6; }
  return a/9.6;
}
vec3 fres(vec3 f0,float c){ return f0+(1.0-f0)*pow(1.0-c,5.0); }
// full material + lighting for one hit, in world space
vec3 shadeObj(int id,vec3 lp,vec3 rd,mat3 Rm,float K,vec3 wp,float pixL,vec3 local){
  bool astro=id!=0; float sc=astro?0.32:1.0;
  vec3 n=objNrm(id,lp,astro?0.0018:0.004);
  float mat=objMap(id,lp,objFine(id)).y;
  float df=1.0-smoothstep(0.003*sc,0.02*sc,pixL);        // procedural detail only where it resolves
  vec3 alb=vec3(0.8); vec3 f0=vec3(0.04); float rough=0.5, metal=0.0, sheen=0.0; vec3 emis=vec3(0.0);
  float wear=texture(uNoise,lp*(astro?3.0:1.2)+vec3(3.7)).r;
  if(mat==M_FABRIC||mat==M_ACCENT){
    alb=mat==M_FABRIC?vec3(0.80,0.78,0.72):vec3(0.42,0.07,0.09); rough=0.86; sheen=0.32;
    alb*=1.0-0.07*smoothstep(0.5,0.8,wear);              // faint scuffing; creases darken through AO
  } else if(mat==M_SHELL){ alb=vec3(0.86,0.86,0.84); rough=0.32+0.14*wear; f0=vec3(0.05);
  } else if(mat==M_METAL){ metal=1.0; f0=vec3(0.66,0.67,0.70); rough=0.24+0.12*texture(uNoise,lp*vec3(9.0,1.5,9.0)).g;
  } else if(mat==M_RUBBER){ alb=vec3(0.05,0.05,0.055); rough=0.88;
  } else if(mat==M_COMPOSITE){ alb=vec3(0.07,0.075,0.085); rough=0.5;
  } else if(mat==M_LED){ alb=vec3(0.02); emis=vec3(0.3,1.6,0.8)*(0.75+0.25*step(0.5,fract(uTime*0.5)));
  } else if(mat==M_LEDAMBER){ alb=vec3(0.02); emis=vec3(1.8,0.9,0.2)*(0.6+0.4*step(0.3,fract(uTime*0.33+0.2)));
  } else if(mat==M_LAMP){ alb=vec3(0.9); emis=vec3(3.2,2.9,2.4); rough=0.1;
  } else if(mat==M_VISOR){ metal=1.0; f0=vec3(0.95,0.72,0.34); rough=0.04;
  } else if(mat==M_HULL||mat==M_RING){
    // painted hull panels: per-panel tone and roughness, recessed seams
    vec2 pc=vec2(atan(lp.y,lp.x)*0.62/0.36,lp.z/0.32); if(mat==M_RING) pc=vec2((atan(lp.y,lp.x)+uRing)*1.95/0.36,lp.z/0.2);
    vec2 ci=floor(pc), cf=fract(pc); float hv=h21(ci);
    alb=vec3(0.6+0.07*hv,0.61+0.07*hv,0.62+0.06*hv); rough=0.34+0.18*h21(ci+7.0); f0=vec3(0.045);
    float seam=1.0-smoothstep(0.0,0.035,min(min(cf.x,1.0-cf.x),min(cf.y,1.0-cf.y)));
    alb*=1.0-0.45*seam*df; rough+=0.2*seam;
    if(mat==M_HULL && lp.z>1.33&&lp.z<1.45 && length(lp.xy)>0.6) alb=vec3(0.46,0.07,0.09);    // crimson band
    if(mat==M_HULL && abs(lp.x)>0.38 && abs(lp.y)<0.16 && lp.z>1.62&&lp.z<2.62){              // "AF-07"
      float gx=(lp.x>0.0?2.62-lp.z:lp.z-1.62)/0.2; int gi=int(floor(gx));
      vec2 gu=vec2(fract(gx)*1.35,(lp.y+0.12)/0.16);
      int code=gi==0?119:gi==1?113:gi==2?64:gi==3?63:7;
      if(gi>=0&&gi<5&&seg7(gu,code)<0.0) alb=vec3(0.12,0.12,0.13);
    }
    if(mat==M_RING){   // habitation windows along the outer face, lit from inside
      float rr=length(lp.xy-vec2(0.0)); vec3 rp=lp-vec3(0.0,0.0,0.3); float ra=(atan(rp.y,rp.x)+uRing)*1.95;
      float win=step(abs(rp.z),0.06)*step(abs(fract(ra/0.24)-0.5),0.16)*step(2.06,length(rp.xy));
      emis+=vec3(1.0,0.72,0.42)*0.9*win*step(0.35,h21(vec2(floor(ra/0.24),3.0)));
    }
  } else if(mat==M_MLI){ metal=1.0; f0=vec3(0.95,0.73,0.36); rough=0.3;
    vec3 cr=texture(uNoise,lp*7.0).gba-0.5; n=normalize(n+cr*0.35*df);                       // crinkled foil
  } else if(mat==M_RADIATOR){ alb=vec3(0.055,0.065,0.08); rough=0.45;
  } else if(mat==M_PIPE){ metal=1.0; f0=vec3(0.95,0.64,0.54); rough=0.34; emis=vec3(0.9,0.3,0.1)*0.04;
  } else if(mat==M_GLASS){ f0=vec3(0.04); alb=vec3(0.0); rough=0.03;
    // interior seen through the pane: warm light with structure at depth (parallax), not a painted glow
    vec3 rlo=transpose(Rm)*rd; vec3 ip=lp+rlo*0.28;
    float bars=smoothstep(0.42,0.5,abs(fract(ip.y*7.0)-0.5))+smoothstep(0.44,0.5,abs(fract(ip.x*5.0)-0.5));
    emis=vec3(1.0,0.74,0.46)*0.55*(1.0-0.6*clamp(bars,0.0,1.0));
  } else if(mat==M_NOZZLE){ metal=1.0; f0=vec3(0.26,0.26,0.28); rough=0.42;
    if(lp.z<-3.3){ vec2 nc=vec2(0.0); float best=9.0;
      for(int k=0;k<3;k++){ float an=float(k)*TAU/3.0+1.5708; vec2 c=vec2(cos(an),sin(an))*0.26; float dd=length(lp.xy-c); if(dd<best){best=dd; nc=c;} }
      float inner=step(0.0,-dot(n.xy,normalize(lp.xy-nc+1e-4)));
      emis=vec3(0.45,0.7,1.6)*inner*smoothstep(-3.9,-3.4,lp.z)*0.9; }   // idle plasma glow inside the bells
  } else if(mat==M_TRUSS){ metal=1.0; f0=vec3(0.56,0.58,0.63); rough=0.4;
  } else if(mat==M_TILE){ alb=vec3(0.085,0.085,0.09); rough=0.82;
    vec2 tc=fract(vec2(atan(lp.y,lp.x)*3.0,lp.z*9.0)); alb*=1.0-0.4*(1.0-smoothstep(0.0,0.06,min(min(tc.x,1.0-tc.x),min(tc.y,1.0-tc.y))))*df; }
  // ---- lighting (world space)
  vec3 N=normalize(Rm*n), V=-rd; float NoV=max(dot(N,V),1e-3);
  vec3 F0=f0, diffC=alb*(1.0-metal);
  float ao=objAO(id,lp,n,astro?0.07:0.3);
  // key light from the brighter of the scene's two stars casts soft self-shadows
  bool k0=dot(uLC0,vec3(1.0))>=dot(uLC1,vec3(1.0));
  vec3 kp=k0?uLP0:uLP1; vec3 kl=normalize(transpose(Rm)*normalize(kp-wp));
  float sh=objShadow(id,lp+n*0.01*sc,kl,sc);
  vec3 Lo=vec3(0.0);
  for(int i=0;i<2;i++){
    vec3 lpos=i==0?uLP0:uLP1, lc=i==0?uLC0:uLC1; float R=i==0?uLX0.x:uLX1.x;
    float sct=i==0?uLX0.y:uLX1.y, r0=R*0.32; vec3 Lv=lpos-wp; float d2=dot(Lv,Lv); vec3 L=Lv*inversesqrt(d2); vec3 c=lc*sct*(r0*r0/(r0*r0+d2))*uObjLod.w;
    float NoL=max(dot(N,L),0.0); vec3 Hh=normalize(L+V); float NoH=max(dot(N,Hh),0.0);
    float a=max(rough*rough,0.002), a2=a*a, dn=NoH*NoH*(a2-1.0)+1.0, D=a2/(PI*dn*dn);
    float kk=(rough+1.0)*(rough+1.0)/8.0, G=NoL/(NoL*(1.0-kk)+kk)*NoV/(NoV*(1.0-kk)+kk);
    vec3 F=fres(F0,max(dot(Hh,V),0.0));
    float s=(i==0)==k0?sh:1.0;
    Lo+=(diffC/PI*(1.0-F)+D*G*F/(4.0*NoL*NoV+1e-4))*c*NoL*s;
  }
  vec3 Fe=fres(F0,NoV);
  vec3 kw=normalize(kp-wp); float lum0=max(dot(local,vec3(0.2126,0.7152,0.0722)),0.02);
  vec3 fill=mix(local,mix(uEnvLo,uEnvHi,0.6)*lum0*1.6,0.3)*(0.7+0.3*dot(N,kw));
  vec3 amb=fill*diffC*ao*(astro?0.5:0.36);
  vec3 refl=envCol(reflect(-V,N),rough,local)*Fe*mix(ao,1.0,0.5)*(1.0-0.65*rough)*(mat==M_VISOR?1.8:1.0);
  vec3 rim=local*pow(1.0-NoV,3.0)*(0.55+sheen)*ao;            // the nebula behind wraps the silhouette
  return Lo+amb+refl+rim+emis;
}

vec3 aces(vec3 x){ return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14),0.0,1.0); }
// 3x3 gaussian upsample: dissolves residual step-jitter, detail layer restores crispness
vec4 neb(vec2 uv){ vec2 e=uNebTexel;
  vec4 c=texture(uNeb,uv)*4.0;
  c+=(texture(uNeb,uv+vec2(e.x,0))+texture(uNeb,uv-vec2(e.x,0))+texture(uNeb,uv+vec2(0,e.y))+texture(uNeb,uv-vec2(0,e.y)))*2.0;
  c+=texture(uNeb,uv+e)+texture(uNeb,uv-e)+texture(uNeb,uv+vec2(e.x,-e.y))+texture(uNeb,uv+vec2(-e.x,e.y));
  return c/16.0; }
// A convincing star: a white-hot core, a glow tinted by its temperature, and a long soft halo.
vec3 starLight(vec3 rd,vec3 lp,float size,vec3 lc){
  vec3 v=normalize(lp-uCam); float a2=max(0.0,2.0-2.0*dot(rd,v)); float s2=size*size;
  float hot=exp(-a2/(s2*0.12));
  float glow=exp(-a2/s2);
  float halo=s2*0.35/(a2+s2*0.35);
  float lum=max(max(lc.r,lc.g),lc.b);
  return vec3(1.0,0.98,0.95)*hot*lum*1.6 + lc*(glow*0.9+halo*0.16);
}
float core(vec3 rd,vec3 lp,float size){ vec3 v=normalize(lp-uCam); float c=dot(rd,v); float a2=max(0.0,2.0-2.0*c);
  return exp(-a2/(size*size))*1.0+ size*size*0.25/(a2+size*size*0.25)*0.12; }
void main(){
  vec2 uv=vUv*2.0-1.0;
  vec3 rd=normalize(uRot*vec3(uv.x*uTan.x,uv.y*uTan.y,-1.0));
  vec2 cuv=vUv-0.5; float r2=dot(cuv,cuv);
  // ---- gravitational lensing: gas near the core bends around an Einstein ring ----
  vec2 suv=vUv; float ring=0.0;
  if(uLens.w>0.0){
    float asp=uRes.x/uRes.y;
    vec2 d=(vUv-uLens.xy)*vec2(asp,1.0); float r=length(d);
    float rE=uLens.z;
    float defl=rE*rE*r/(r*r+rE*rE*0.04)*uLens.w;               // point-lens deflection, softened at the centre
    suv=vUv-normalize(d+1e-6)*vec2(1.0/asp,1.0)*min(defl,r*0.9)*smoothstep(rE*9.0,rE*2.0,r);
    ring=exp(-pow((r-rE)/(rE*0.45),2.0))*uLens.w;
  }
  float pix=2.0*uTan.y/uRes.y;   // radians per pixel (anti-aliasing, star footprint)
  vec4 N=neb(suv);
  if(uDbg>0.5 && uDbg<1.5){ o=vec4(N.rgb,1.0); return; }
  vec2 ca=cuv*r2*0.006;
  vec3 col=vec3(texture(uNeb,suv+ca).r,N.g,texture(uNeb,suv-ca).b);
  col+=col*ring*0.45;   // a faint brightening where lensed light piles up (no hard ring)
  float T=N.a;
  float mask=1.0;
  // the gas pass's depth: detail is anchored where the gas actually is, so near clouds carry large
  // features and far clouds small, softer ones, and the detail stays attached to the gas in motion
  // smooth (bloom-blurred) depth: the marble is a fine function of 3D position, so a stepped depth
  // would shatter it; a smooth one bends it with the gas instead
  float gdr=texture(uBloom,suv).a;
  float gasD=clamp(gdr*uMarchFar,30.0,uMarchFar);
  if(uFlatD>0.5) gasD=uDet.w;   // test hook: the old fixed-distance detail
  float depthK=mix(1.2,0.28,smoothstep(50.0,300.0,gasD));   // aerial perspective for the detail
  if(uDbg>1.5){ o=vec4(vec3(gdr),1.0); return; }
  // ---- full-res detail: filaments & fluid curls the low-res volume can't resolve.
  // Sampled at a world point uDet.w along the ray so it parallaxes like distant gas.
  if(uDet.x>0.0){
    vec3 wp=(uCam+rd*gasD+uOff)*uDet.y;
    float tm=uTime*0.012;
    vec4 a=texture(uNoise,wp*0.30+vec3(0.0,tm,tm*0.6));
    wp+=(a.gba-0.5)*(0.16+uDet.z*0.7);
    vec4 b=texture(uNoise,wp*0.70+vec3(tm,-tm*0.7,2.3));
    wp+=(b.gba-0.5)*(0.07+uDet.z*0.45);
    float f=texture(uNoise,wp).r*0.65+texture(uNoise,wp*2.1+1.3).r*0.35;
    float flow=0.5+0.5*sin(dot(wp,vec3(2.1,1.3,1.7))*2.4+b.r*9.0+f*5.0);
    float det=mix(f,flow*0.55+f*0.45,uDet.z);
    float lum=dot(col,vec3(0.2126,0.7152,0.0722));
    float m=smoothstep(0.0,0.6,1.0-T)*(1.0-0.55*smoothstep(0.4,2.5,lum*uExposure));
    m*=depthK;
    col*=1.0+(det-0.5)*1.6*uDet.x*m;
    col+=uDetTint*pow(det,6.0)*uDet.x*m*dot(col,vec3(0.33))*0.8;
  }
  // ---- marbled fluid: nested domain warps of a low-frequency field, with filaments
  // along its contours — the curling ink look of the emerald reference ----
  if(uSwirl.x>0.0){
    // classic two-level domain warp, built only from the smooth low-frequency channels
    vec3 p=(uCam+rd*gasD+uOff)*uSwirl.y;
    float tm=uTime*0.0035;
    vec3 q=vec3(texture(uNoise,p+vec3(0.0,tm,0.0)).g, texture(uNoise,p+vec3(5.2,1.3,tm)).b, texture(uNoise,p+vec3(1.7,9.2,0.0)).a)-0.5;
    vec3 r=vec3(texture(uNoise,p+q*uSwirl.z+vec3(1.7,tm,9.2)).g, texture(uNoise,p+q*uSwirl.z+vec3(8.3,2.8,0.0)).b, 0.0)-0.5;
    float v=texture(uNoise,p+vec3(r.xy,q.z)*uSwirl.z+vec3(3.1,0.0,tm)).g;
    float fil=0.5+0.5*sin(v*uSwirl.w);
    fil=fil*fil*fil*fil;                        // thin bright filaments along the swirl contours
    // a second, finer generation of eddies advected by the first: small curls riding the large swirls
    vec3 p2=p*2.7+vec3(r.xy,q.z)*uSwirl.z*1.6+v*0.9;
    vec3 q2=vec3(texture(uNoise,p2+vec3(2.3,tm*1.6,7.1)).g, texture(uNoise,p2+vec3(6.1,4.4,tm)).b, 0.0)-0.5;
    float v2=texture(uNoise,p2+q2*uSwirl.z*0.9+vec3(0.0,9.1,tm)).g;
    float fil2=pow(0.5+0.5*sin(v2*uSwirl.w*0.9+v*4.0),12.0);   // sparse thin bright edges, not stripes
    float m2=smoothstep(0.0,0.6,1.0-T)*depthK;
    float lum0=dot(col,vec3(0.2126,0.7152,0.0722));
    // eddy cores sink dark, their rims catch light: contrast like the reference, not an even wash
    float core=smoothstep(0.38,0.18,v2)*0.55+smoothstep(0.4,0.22,v)*0.3;
    float k=(v-0.5)*0.85+(fil-0.25)*0.32+(v2-0.5)*0.45+fil2*0.3-core;
    col*=max(0.0,1.0+k*uSwirl.x*m2);
    col+=uDetTint*(fil*0.7+fil2*0.5)*uSwirl.x*m2*lum0*0.32;
    // rust regions with marbled borders, as in the reference: the hue changes, the light does not
    float om=smoothstep(0.58,0.86,texture(uNoise,p*0.42+vec3(4.0,1.0,tm*0.5)).a+(v-0.5)*0.22+(v2-0.5)*0.12);
    vec3 rust=uSwirlTint/max(dot(uSwirlTint,vec3(0.2126,0.7152,0.0722)),1e-3)*dot(col,vec3(0.2126,0.7152,0.0722))*1.18;
    col=mix(col,rust,om*om*uSwirl.x*m2*1.25);
  }
  float tHit=1e9;
  // ---- planet (full-res analytic, anti-aliased limb) ----
  if(uPlanet.w>0.0){
    vec3 oc=uCam-uPlanet.xyz; float b=dot(oc,rd); float tc=-b;
    if(tc>0.0){
      float dRay=sqrt(max(dot(oc,oc)-b*b,0.0));
      float cov=clamp((uPlanet.w-dRay)/(tc*pix)+0.5,0.0,1.0);
      vec3 Ld0=normalize(uPlanetLP-uPlanet.xyz);
      vec3 cp=uCam+rd*tc;
      // thin atmosphere halo beyond the limb, only on the sunward side
      float dd=dRay-uPlanet.w;
      float side=smoothstep(-0.35,0.6,dot(normalize(cp-uPlanet.xyz),Ld0));
      col+=vec3(0.55,0.66,0.82)*uPlanetLC*exp(-max(dd,0.0)/(uPlanet.w*0.018))*side*0.2*T*uPlanetVis*(1.0-cov);
      if(cov>0.0){
        float h=uPlanet.w*uPlanet.w-dRay*dRay;
        float th=h>0.0 ? tc-sqrt(h) : tc;
        vec3 p=uCam+rd*th; vec3 n=normalize(p-uPlanet.xyz);
        tHit=th;
        float ndl=dot(n,Ld0), mu=max(dot(n,-rd),0.0);
        // ---- a banded giant: axial tilt, zonal jets that shear the bands, eddies rolling along the belt
        // edges, one long-lived storm, mottled polar hoods. Fine structure fades out below a pixel.
        const float TL=0.36; float sp=uTime*0.003;
        vec3 tn=vec3(n.x*cos(TL)+n.y*sin(TL),-n.x*sin(TL)+n.y*cos(TL),n.z);              // into the tilted body frame
        vec3 sn=vec3(tn.x*cos(sp)-tn.z*sin(sp),tn.y,tn.x*sin(sp)+tn.z*cos(sp));          // and its slow spin
        float fine=1.0-smoothstep(0.006,0.03,th*pix/uPlanet.w);
        vec3 zq=vec3(sn.x,sn.y*4.5,sn.z);                                                 // stretched east–west
        float w1=texture(uNoise,zq*0.42+vec3(0.0,0.0,uTime*0.0015)).g-0.5;
        float w2=texture(uNoise,zq*1.15+vec3(3.1,0.7,1.9)).b-0.5;
        float la=sn.y+w1*0.07+w2*0.03*fine;
        float pr=sin(la*9.5+0.4)*0.62+sin(la*17.0+1.9)*0.28+sin(la*33.0+0.7)*0.10;
        float belt=smoothstep(-0.3,0.34,pr);
        float edge=1.0-smoothstep(0.0,0.3,abs(pr));
        float ed=texture(uNoise,vec3(sn.x*2.6,sn.y*7.0,sn.z*2.6)+vec3(w1,w2,0.0)*1.6).a-0.5;
        belt=clamp(belt+ed*edge*0.6*fine,0.0,1.0);
        vec3 zone=vec3(0.62,0.55,0.45), beltC=vec3(0.36,0.25,0.18);
        vec3 surf=mix(zone,beltC,belt);
        surf=mix(surf,vec3(0.24,0.16,0.12),smoothstep(0.55,0.95,sin(la*33.0+0.7))*belt*0.45);
        surf*=mix(vec3(1.0),vec3(1.07,0.98,0.88),0.5+0.5*sin(la*5.0+1.0));            // zones differ: whiter, more ochre
        surf*=mix(1.0,0.9+0.2*texture(uNoise,vec3(sn.x*3.2,sn.y*26.0,sn.z*3.2)).r,fine);   // fine zonal streaks
        // storm: an anticyclone in the southern belt, its spiral arms and pale collar
        float lon=atan(sn.x,sn.z), dl=mod(lon-1.1+3.14159265,6.2831853)-3.14159265;
        vec2 se=vec2(dl*0.93/0.16,(sn.y+0.36)/0.075); float sr=length(se);
        float sa=atan(se.y,se.x)+sr*2.2-uTime*0.02;
        float sw=texture(uNoise,vec3(cos(sa),sin(sa),sr)*0.35+vec3(2.0)).g;
        surf=mix(surf,mix(vec3(0.58,0.30,0.20),vec3(0.74,0.48,0.33),sw),smoothstep(1.0,0.62,sr));
        surf=mix(surf,zone*1.05,exp(-pow((sr-1.08)/0.14,2.0))*0.45);
        float pole=smoothstep(0.62,0.88,abs(sn.y)+w1*0.08);
        surf=mix(surf,vec3(0.33,0.31,0.31)*(0.85+0.3*texture(uNoise,sn*1.7).r),pole*0.75);
        // light: a soft terminator (deep atmosphere), limb darkening, reddened twilight, sunward limb haze
        float day=smoothstep(-0.10,0.95,ndl);
        vec3 tw=mix(vec3(1.0,0.55,0.32),vec3(1.0),smoothstep(-0.05,0.3,ndl));
        vec3 pc=surf*day*pow(max(mu,0.03),0.28)*tw*uPlanetLC*0.72;
        pc+=vec3(0.62,0.72,0.86)*pow(1.0-mu,3.0)*smoothstep(-0.2,0.5,ndl)*uPlanetLC*0.22;
        pc+=uHaze*0.05*(1.0-day);
        // emergence: far away the disc dissolves into the gas (aerial perspective);
        // thick gas in front (low T) still veils it, so it is revealed through the gaps
        // the planet is always solid. Here col is the gas *in front of it* (the gas pass stops at the
        // surface) and T is the transmittance to it, so emergence comes from real occlusion plus haze.
        pc=mix(uHaze*0.22,pc,exp(-th/uPlanetFog));
        // beyond the marched range the gas still exists (the backdrop stands in for it): extinction
        float fk=exp(-max(th-uMarchFar*0.8,0.0)/60.0), a=cov*fk;
        col+=pc*T*a;
        // stars behind it go as soon as the disc is visibly there (not in proportion to its fade),
        // so the night side reads as a dark silhouette, never as a see-through disc
        mask*=1.0-cov*smoothstep(0.0,0.3,fk);
      }
    }
  }
  // ---- dense faint starfield: thousands of unresolved suns behind the gas, at native resolution.
  // Star size follows the pixel footprint (energy-conserving), so it neither aliases nor shrinks in captures.
  if(uSky.w>0.0){
    vec3 a=abs(rd); vec2 fuv; float face;
    if(a.x>=a.y&&a.x>=a.z){ fuv=rd.yz/a.x; face=rd.x>0.0?0.0:1.0; }
    else if(a.y>=a.z){ fuv=rd.xz/a.y; face=rd.y>0.0?2.0:3.0; }
    else { fuv=rd.xy/a.z; face=rd.z>0.0?4.0:5.0; }
    float band=exp(-pow(dot(rd,normalize(vec3(0.25,0.92,-0.3)))/0.3,2.0));
    vec3 sk=vec3(0.0);
    for(int L=0;L<2;L++){
      float sc=L==0?260.0:640.0;
      vec2 g=fuv*sc, cell=floor(g), fr=fract(g);
      float h=hash(cell+face*137.0+float(L)*91.7);
      if(h>mix(0.90,0.70,band)){
        vec2 c=0.15+0.7*vec2(hash(cell+3.1+face),hash(cell+7.7+face*3.0));
        float b=0.06+pow(hash(cell+11.3+face),7.0)*(L==0?1.6:0.6);
        float sig=max(0.18/sc, pix*0.75), sig0=0.18/sc;           // angular radius vs pixel footprint
        float d2=dot(fr-c,fr-c)/(sc*sc);
        float e=exp(-d2/(sig*sig))*(sig0*sig0)/(sig*sig);
        vec3 tc=mix(vec3(1.0,0.82,0.66),vec3(0.74,0.84,1.0),hash(cell+5.5+face));
        sk+=tc*b*e;
      }
    }
    col+=sk*mix(vec3(1.0),uSky.rgb,0.35)*uSky.w*T*T*mask;
  }
  // ---- distant galaxies: only where the sky is clear (they sit behind every cloud) ----
  for(int g=0;g<4;g++){
    vec4 A=uGal[g*2], B=uGal[g*2+1];
    if(dot(rd,A.xyz)<cos(A.w*7.0)) continue;
    vec3 ax=B.xyz, ay=cross(A.xyz,ax);
    vec2 q=vec2(dot(rd,ax),dot(rd,ay))/A.w; q.y/=B.w;
    float r=length(q), th=atan(q.y,q.x);
    float arms=0.5+0.5*cos(2.0*th-log(r+0.05)*3.2);
    float disc=exp(-r*2.4)*(0.45+0.55*arms*smoothstep(0.08,0.5,r));
    float bulge=exp(-r*r*40.0);
    vec3 gc=vec3(0.55,0.68,1.0)*disc*0.16+vec3(1.0,0.86,0.64)*bulge*0.55;
    col+=gc*T*T*mask;
  }
  // ---- star cores (crisp at full res; halos come from the volume) ----
  float dl0=length(uLP0-uCam), dl1=length(uLP1-uCam);
  if(uLX0.w>0.0 && dl0<tHit) col+=starLight(rd,uLP0,uLX0.w,uLC0)*pow(T,0.5)*0.9;
  if(uLX1.w>0.0 && dl1<tHit) col+=starLight(rd,uLP1,uLX1.w,uLC1)*pow(T,0.5)*0.9;
  // ---- meteor ----
  if(uMB.w>0.0){
    vec3 H=mix(uMA.xyz,uMB.xyz,uMA.w), S=mix(uMA.xyz,uMB.xyz,max(uMA.w-0.3,0.0));
    vec3 u=H-S, w0=uCam-S; float bb=dot(rd,u), cc=dot(u,u), dd=dot(rd,w0), ee=dot(u,w0);
    float den=max(cc-bb*bb,1e-5); float tc=clamp((ee-bb*dd)/den,0.0,1.0);
    vec3 P2=S+u*tc; float sc=max(dot(P2-uCam,rd),0.1); float dist=length(uCam+rd*sc-P2);
    float ang=dist/sc;
    float w=0.0006+0.0016*tc;                                   // tapers from the head back
    float g=exp(-pow(ang/w,2.0))*pow(tc,2.5)*1.6;              // hot core
    g+=exp(-pow(ang/(w*7.0),2.0))*pow(tc,4.0)*0.22;            // ionised wake
    float hd=length(uCam+rd*max(dot(H-uCam,rd),0.1)-H)/max(dot(H-uCam,rd),0.1);
    g+=exp(-pow(hd/0.004,2.0))*1.2+exp(-pow(hd/0.02,2.0))*0.12; // head bloom
    col+=mix(vec3(1.4,0.18,0.35),vec3(2.4,1.8,1.8),tc*tc*tc)*g*uMB.w*pow(T,0.3);
  }
  // ---- survey vessel AF-07 with its EVA crew member (Emerald), drifting astronaut (Ember Sea) ----
  if(uShip.w>0.0){
    vec3 lpS,rlS,cS=vec3(0.0),cE=vec3(0.0); float twS=1e9,twE=1e9,aS=0.0,aE=0.0;
    float cov=traceObj(0,uShip,uShipRot,uShipK,rd,pix,lpS,twS,rlS);
    if(cov>0.0){
      cS=shadeObj(0,lpS,rd,uShipRot,uShipK,uCam+rd*twS,pix*twS/uShipK,localNeb(vUv));
      cS=mix(cS,col,(1.0-exp(-twS*0.006))*0.5);   // aerial perspective through the gas
      aS=cov*uShipVis;
    } else twS=1e9;
    if(uEva.w>0.0){
      vec3 lpE,rlE; float ce=traceObj(2,uEva,uEvaRot,uEvaK,rd,pix,lpE,twE,rlE);
      if(ce>0.0){ cE=shadeObj(2,lpE,rd,uEvaRot,uEvaK,uCam+rd*twE,pix*twE/uEvaK,localNeb(vUv));
        cE=mix(cE,col,(1.0-exp(-twE*0.006))*0.5); aE=ce*uShipVis; } else twE=1e9;
    }
    if(twE>twS){ col=mix(col,cE,aE); col=mix(col,cS,aS); } else { col=mix(col,cS,aS); col=mix(col,cE,aE); }
    mask*=(1.0-aS)*(1.0-aE);
    // navigation lights: port red and starboard green on the radiator tips, a white strobe at the bow
    vec3 nl[3]; nl[0]=uShipRot*vec3(2.74,0.0,-1.45); nl[1]=uShipRot*vec3(-2.74,0.0,-1.45); nl[2]=uShipRot*vec3(0.0,0.675,3.3);
    vec3 nc[3]; nc[0]=vec3(2.0,0.15,0.1); nc[1]=vec3(0.15,2.0,0.4); nc[2]=vec3(2.0,1.9,1.7);
    for(int k=0;k<3;k++){ vec3 v=uShip.xyz+nl[k]*uShipK-uCam; float dv=length(v); if(dv>twS+0.05*uShipK) continue;   // hidden behind the hull
      float cs=dot(rd,v/dv); float a2=max(0.0,2.0-2.0*cs)*dv*dv/(uShipK*uShipK);
      float blink=k==2? step(0.92,fract(uTime*0.55)) : 0.55+0.45*step(0.5,fract(uTime*0.25+float(k)*0.5));
      col+=nc[k]*exp(-a2/0.0009)*blink*0.9*uShipVis; }
  }
  if(uAstro.w>0.0){
    vec3 lp,rl; float tw;
    float cov=traceObj(1,uAstro,uAstroRot,uAstroK,rd,pix,lp,tw,rl);
    if(cov>0.0){
      vec3 sc=shadeObj(1,lp,rd,uAstroRot,uAstroK,uCam+rd*tw,pix*tw/uAstroK,localNeb(vUv));
      float a=cov*uAstroVis;
      col=mix(col,sc,a); mask*=1.0-a;
    }
  }
  // ---- audio response: bright gas breathes with the bass; dark regions stay still ----
  { float lum=dot(col,vec3(0.2126,0.7152,0.0722));
    col*=1.0+(uAudio.x-1.0)*smoothstep(0.08,1.2,lum*uExposure); }
  // ---- bloom + grade ----
  col+=texture(uBloom,vUv).rgb*uBloomAmt*mix(1.0,uAudio.x,0.6);
  col*=uExposure*uFade*uGrade.x;
  col*=vec3(1.0+uGrade.w*0.11,1.0+uGrade.w*0.012,1.0-uGrade.w*0.11);   // white balance
  col=aces(col);
  float l=dot(col,vec3(0.2126,0.7152,0.0722));
  col=mix(vec3(l),col,uSat*uGrade.z);
  col=mix(col,col*uGain,smoothstep(0.25,0.9,l));   // per-scene highlight tint
  col*=1.0-r2*uLook.x;
  col=pow(col,vec3(1.0/2.2));
  col=clamp((col-0.42)*uGrade.y+0.42,0.0,1.0);   // contrast around a dark mid-point
  // gentle toe: keep true blacks, then a faint cinematic tint in the deepest shadows
  col=max(col-0.012,0.0)*1.012;
  col+=uLift*0.18*(1.0-smoothstep(0.0,0.18,l))*uFade;
  col+=(hashU(uvec3(uvec2(gl_FragCoord.xy),uint(uSeed)))-0.5)*uGrain*uLook.y*(1.0-l*0.6);
  o=vec4(col, T*mask);
}