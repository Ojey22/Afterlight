
const mat3 ROT = mat3(0.00,0.80,0.60,-0.80,0.36,-0.48,-0.60,-0.48,0.64);
vec2 pathXY(float z){ float s=-z/${SEG}.0; return vec2(18.0*sin(s*1.1), 6.0*sin(s*0.7+0.5)); }
