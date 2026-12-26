package com.politiqueci.app;

/**
 * The picture of a call or live with effects on, in one pass: the same looks as the website
 * (lib/call-effects.ts) and the iPhone app (EffectsRenderer.swift). Texture coordinates are picture
 * coordinates everywhere, (0,0) at the top left. The numbers behind each look (colour matrix,
 * style, blur) come from the page, so a new colour filter needs no new app.
 */
final class EffectsShader {

    /** uFlip 1: the picture's top at the top of the frame (what WebRTC expects); 0: its first row first (what the models read). */
    static final String VERTEX = "attribute vec2 p;\n"
        + "uniform float uFlip;\n"
        + "varying vec2 v;\n"
        + "void main(){ v = vec2((p.x+1.)*.5, uFlip > .5 ? (1.-p.y)*.5 : (p.y+1.)*.5); gl_Position = vec4(p,0.,1.); }\n";

    /** Copy to a smaller picture (four readings per point, so fine detail does not shimmer). */
    static final String COPY = "precision highp float;\n"
        + "varying vec2 v;\n"
        + "uniform sampler2D uVid;\n"
        + "uniform vec2 uStep;\n"
        + "void main(){\n"
        + "  gl_FragColor = (texture2D(uVid, v + uStep * vec2(-.25,-.25)) + texture2D(uVid, v + uStep * vec2(.25,-.25))\n"
        + "    + texture2D(uVid, v + uStep * vec2(-.25,.25)) + texture2D(uVid, v + uStep * vec2(.25,.25))) * .25;\n"
        + "}\n";

    static final String LOOK = "precision highp float;\n"
        + "varying vec2 v;\n"
        + "uniform sampler2D uVid, uMask, uBg, uSmall, uOver;\n"
        + "uniform float uBgMode, uStyle, uBlur, uTouch, uLow, uTime, uAspect, uDraw;\n"
        + "uniform vec3 uR, uG, uB, uOff;\n"
        + "uniform vec4 uBgMap;\n"
        + "uniform vec2 uPx;\n"
        // up to three lenses (centre, radius, strength) that enlarge what is under them
        + "uniform vec4 uW[3];\n"
        + "vec3 blurS(vec2 q, float r){\n"
        + "  vec3 s = texture2D(uSmall, q).rgb;\n"
        + "  for (int i = 0; i < 12; i++) {\n"
        + "    float a = float(i) * .5235988 + (r > 2. ? .26 : 0.);\n"
        + "    vec2 d = vec2(cos(a), sin(a)) * uPx;\n"
        + "    s += texture2D(uSmall, q + d * r).rgb;\n"
        + "    s += texture2D(uSmall, q + d * r * .62).rgb;\n"
        + "    s += texture2D(uSmall, q + d * r * .3).rgb;\n"
        + "  }\n"
        + "  return s / 37.;\n"
        + "}\n"
        + "float lumS(vec2 q){ return dot(texture2D(uSmall, q).rgb, vec3(.299, .587, .114)); }\n"
        // outline strength (Sobel on the small copy)
        + "float edge(vec2 q){\n"
        + "  vec2 e = uPx;\n"
        + "  float tl = lumS(q + vec2(-e.x, -e.y)), t = lumS(q + vec2(0., -e.y)), tr = lumS(q + vec2(e.x, -e.y));\n"
        + "  float l = lumS(q + vec2(-e.x, 0.)), r = lumS(q + vec2(e.x, 0.));\n"
        + "  float bl = lumS(q + vec2(-e.x, e.y)), b = lumS(q + vec2(0., e.y)), br = lumS(q + vec2(e.x, e.y));\n"
        + "  float gx = tr + 2. * r + br - tl - 2. * l - bl;\n"
        + "  float gy = bl + 2. * b + br - tl - 2. * t - tr;\n"
        + "  return length(vec2(gx, gy));\n"
        + "}\n"
        + "float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }\n"
        + "vec3 hue(float h){ return clamp(abs(mod(h * 6. + vec3(0., 4., 2.), 6.) - 3.) - 1., 0., 1.); }\n"
        + "bool style(float n){ return abs(uStyle - n) < .5; }\n"
        + "void main(){\n"
        + "  vec2 q = v;\n"
        + "  for (int i = 0; i < 3; i++) {\n"
        + "    vec4 w = uW[i];\n"
        + "    if (w.z > 0.) {\n"
        + "      vec2 d = (q - w.xy) * vec2(uAspect, 1.);\n"
        + "      float f = clamp(length(d) / w.z, 0., 1.);\n"
        + "      q = w.xy + (q - w.xy) * (1. - w.w * (1. - f * f));\n"
        + "    }\n"
        + "  }\n"
        // pixel art: one colour per block, about 56 blocks across
        + "  if (style(6.)) { vec2 n = vec2(56., 56. / uAspect); q = (floor(q * n) + .5) / n; }\n"
        + "  vec3 c = texture2D(uVid, q).rgb;\n"
        + "  if (style(4.)) {\n"
        // old video tape: colours slipping sideways, a rolling line, grain
        + "    float j = (hash(vec2(floor(uTime * 12.), floor(q.y * 90.))) - .5) * .004;\n"
        + "    float tear = smoothstep(.985, 1., sin(q.y * 3. - uTime * 1.7)) * .02;\n"
        + "    c = vec3(texture2D(uVid, q + vec2(.006 + j + tear, 0.)).r, texture2D(uVid, q + vec2(j + tear, 0.)).g, texture2D(uVid, q - vec2(.006 - j - tear, 0.)).b);\n"
        + "  }\n"
        + "  float m = 1.;\n"
        + "  if (uBgMode > .5) m = smoothstep(.35, .75, texture2D(uMask, q).r);\n"
        + "  if (uTouch > 0.) { vec3 b = blurS(q, 1.4); float d = length(c - b); c = mix(c, b, uTouch * exp(-d * d * 60.) * m); }\n"
        + "  if (uBgMode > 1.5) c = mix(texture2D(uBg, v * uBgMap.xy + uBgMap.zw).rgb, c, m);\n"
        + "  else if (uBgMode > .5) c = mix(blurS(q, uBlur), c, m);\n"
        + "  if (uLow > 0.) c = min(pow(c, vec3(1. / (1. + uLow * .8))) * (1. + uLow * .12), 1.);\n"
        + "  c = vec3(dot(uR, c), dot(uG, c), dot(uB, c)) + uOff;\n"
        + "  if (style(1.)) {\n"
        // cartoon: flat colours with dark outlines
        + "    vec3 s = mix(c, blurS(q, 1.), .6);\n"
        + "    c = floor(s * 5. + .5) / 5.;\n"
        + "    c = mix(c, vec3(.06), smoothstep(.28, .55, edge(q)));\n"
        + "  } else if (style(2.)) {\n"
        // pencil sketch on paper
        + "    float e = smoothstep(.08, .45, edge(q));\n"
        + "    float shade = .82 + .18 * smoothstep(.15, .6, dot(c, vec3(.299, .587, .114)));\n"
        + "    c = vec3(1., .98, .94) * shade * (.97 + .03 * hash(q * 900.)) * (1. - e * .85);\n"
        + "  } else if (style(3.)) {\n"
        // neon: glowing outlines whose colour turns slowly, on a dark picture
        + "    c = c * .18 + hue(fract(uTime * .08 + q.y * .5)) * smoothstep(.12, .5, edge(q)) * 1.4;\n"
        + "  } else if (style(4.)) {\n"
        + "    c *= .9 + .1 * sin(q.y * 900.);\n"
        + "    c += (hash(q * 700. + uTime) - .5) * .07;\n"
        + "  } else if (style(5.)) {\n"
        // heat camera: dark blue (cold) to white (hot), from brightness
        + "    float l = dot(c, vec3(.299, .587, .114));\n"
        + "    c = l < .25 ? mix(vec3(0., 0., .2), vec3(.45, 0., .75), l * 4.)\n"
        + "      : l < .5 ? mix(vec3(.45, 0., .75), vec3(.95, .1, .2), (l - .25) * 4.)\n"
        + "      : l < .75 ? mix(vec3(.95, .1, .2), vec3(1., .8, 0.), (l - .5) * 4.)\n"
        + "      : mix(vec3(1., .8, 0.), vec3(1.), (l - .75) * 4.);\n"
        + "  }\n"
        + "  c = clamp(c, 0., 1.);\n"
        // the face drawing, already multiplied by its own opacity
        + "  if (uDraw > .5) { vec4 d = texture2D(uOver, v); c = c * (1. - d.a) + d.rgb; }\n"
        + "  gl_FragColor = vec4(c, 1.);\n"
        + "}\n";

    private EffectsShader() {}
}
