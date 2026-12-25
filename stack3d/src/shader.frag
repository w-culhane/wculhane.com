#version 300 es
precision mediump float;

uniform highp float shine; // or 0 for flat colors
uniform float clear; // how much to show of a clear layer, or 0 for others
uniform bool is_reflecting; // whether to show the long lights in what is shiny or clear
uniform vec3 lamp; // the direction of it
uniform highp vec3 region; // the lowest x and y of the picture of the heights around the focus, and its size
uniform highp vec3 whole; // the same for the picture of everything
uniform highp vec3 focus; // the x and y of where the viewer looks, and how far away that is
uniform highp float highest; // what 1 is in it
uniform highp sampler2D heights;
uniform highp sampler2D all_heights;
uniform highp vec2 fade; // the bottom of the base and where it starts to fade out, or the same for others

uniform bool is_sheet; // whether to draw a picture of the layer from above
uniform bool has_colors; // whether that has colors, or only how much is covered
uniform highp sampler2D sheet;
uniform highp float swap; // how large a pixel is where only the picture is left, or 0 without one
uniform highp float pixel; // the size of one at a distance of 1
uniform bool is_under; // whether it is only for the sides, under the one for the top
uniform highp vec2 sides; // how tall the boxes in the picture are, and how wide most of them are

in vec4 shaded;
in highp vec3 normal;
in highp vec3 within;
flat in highp vec3 half_box;
in highp vec3 toward;
in float bright;
in highp vec3 spot;
out vec4 result;

vec4 shade; // the color, and how much of the pixel it covers

const float STRIPS = 14.0; // how close together the long lights are

const vec2 ECHOES[4] = vec2[](vec2(0.38, 0.9), vec2(0.52, 0.6), vec2(0.71, 0.38), vec2(0.95, 0.2)); // how far down each outline of the base is, and how bright
const vec3 GLOW = vec3(0.42, 0.51, 0.62); // of the outlines

// How far away to look for taller things, and which ways
const float NEAR[3] = float[](0.7, 0.2, 0.06);
const vec2 WAYS[6] = vec2[](vec2(0.97, 0.26), vec2(0.26, 0.97), vec2(-0.71, 0.71), vec2(-0.97, -0.26), vec2(-0.26, -0.97), vec2(0.71, -0.71));
const float DARK = 1.6; // how much darker things get between taller ones

// Which smaller version of a picture to use, where the pixels are as far apart as the places to look in are.
// Otherwise, the edges of things leave lines.
float level_of(highp sampler2D picture, highp float size, float away) {
    return max(log2(away * float(textureSize(picture, 0).x) / size) + 0.2, 0.0);
}

// How much taller things are at a place. `near` is how much of that is from the picture around the focus,
// and the levels are of that picture and of the one of everything.
highp float above(highp vec2 place, float near, vec2 levels) {
    highp float height = 0.0;
    if (near > 0.0) height += near * textureLod(heights, (place - region.xy) / region.z, levels.x).r;
    if (near < 1.0) height += (1.0 - near) * textureLod(all_heights, (place - whole.xy) / whole.z, levels.y).r;
    // The heights aren't exact, so ignore what is about the same.
    return max(height * height * highest - spot.z - 0.012 * height * highest - 0.004, 0.0);
}

// How much light is left between the taller things around a face
float open(vec3 facing) {
    highp vec2 out_of = facing.xy;
    highp vec2 start = spot.xy + 0.03 * out_of;
    // The picture around the focus always goes at least 1.5 times as far as that is away. All of this is from
    // where the viewer is instead of what the picture has now, so that nothing jumps when that changes.
    highp vec2 aside = abs(spot.xy - focus.xy) / focus.z;
    float inside = 1.0 - smoothstep(0.9, 1.35, max(aside.x, aside.y));
    inside *= 1.0 - smoothstep(0.09, 0.125, focus.z / whole.z); // it isn't there from farther away
    float taken = 0.0;
    float count = 0.0;
    // The closest ones are too close to tell apart from far away, or on something about as thin as a pixel.
    int rings = shade.a < 0.7 ? 1 : 3;
    for (int ring = 0; ring < rings; ring++) {
        float away = NEAR[ring];
        float seen = ring > 0 ? 1.0 - smoothstep(80.0, 110.0, focus.z / away) : 1.0;
        if (seen == 0.0) break;
        float near = inside * (1.0 - smoothstep(0.35, 0.5, away / focus.z)); // or it would go past the picture
        vec2 levels = vec2(level_of(heights, region.z, away), level_of(all_heights, whole.z, away));
        for (int i = 0; i < 6; i++) {
            highp vec2 way = ring == 1 ? vec2(-WAYS[i].y, WAYS[i].x) : WAYS[i];
            if (dot(way, out_of) < 0.0) way = -way; // not into what the face is on
            highp float up = above(start + away * way, near, levels);
            taken += seen * up / sqrt(up * up + away * away);
            count += seen;
        }
    }
    vec2 edge = smoothstep(0.0, 0.05, 0.5 - abs((spot.xy - whole.xy) / whole.z - 0.5));
    return exp(-DARK * edge.x * edge.y * taken / count);
}

// How much of the light a shiny face reflects from this angle, by Schlick's version of Fresnel
vec3 reflected(vec3 view, vec3 facing) {
    return mix(shade.rgb, vec3(1), pow(1.0 - min(abs(dot(view, facing)), 1.0), 5.0));
}

// What it reflects: a sky that is brighter higher up, a wide lamp that turns with the viewer, and the
// things around it lower down. There are also long lights across the sky that stay in place, so that
// they move over metal when the view turns. All of it is smooth, so nothing flickers.
vec3 surroundings(vec3 view, vec3 facing) {
    vec3 way = reflect(-view, facing);
    float near = dot(way, lamp);
    float strip = 0.5 + 0.5 * cos(STRIPS * dot(way.xy, vec2(0.8, 0.6)));
    float lights = is_reflecting ? strip * strip * strip : 0.3125; // or about as much light from everywhere
    float sky = 0.3 + 0.1 * way.z + 0.25 * pow(max(near, 0.0), shine) + 0.55 * lights;
    vec3 around = mix(0.2 + 0.2 * shade.rgb, vec3(sky), smoothstep(-0.5, 0.3, way.z));
    return around * (1.0 + 0.3 * near) * bright;
}

vec3 encoded(vec3 light) {
    return pow(light, vec3(1.0 / 2.2)); // about sRGB
}

// Less than one step of the screen's colors, so that large faces don't show the steps
float dither() {
    highp float n = dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715));
    return (fract(52.9829189 * fract(n)) - 0.5) / 255.0;
}

// Something clear, such as glass: a light tint, bright edges, and reflections of long lights with sharp sides.
// The lights are in fixed places, so they slide over it when the view turns.
vec4 glass(vec3 view, vec3 facing) {
    highp vec3 from_edge = half_box - abs(within) + 1e6 * abs(facing);
    highp float edge = min(from_edge.x, min(from_edge.y, from_edge.z));
    highp float line = max(2.0 * fwidth(edge), 0.005 * half_box.x);
    vec3 way = reflect(-view, facing);
    float across = dot(way, vec3(0.8, 0.6, 0.35));
    float strip = smoothstep(0.80, 0.86, sin(9.0 * across)) + 0.6 * smoothstep(0.9, 0.95, sin(9.0 * across + 1.1));
    float part = reflected(view, facing).g;
    float side = 1.0 - abs(facing.z);
    float tint = 0.10 + 0.08 * side;
    float lights = is_reflecting ? min((0.1 + 0.9 * part) * (0.35 + 1.6 * strip), 0.3) : 0.0;
    float shining = lights + 0.5 * (1.0 - smoothstep(0.0, line, edge));
    vec3 color = tint * vec3(0.30, 0.52, 0.55) + shining * vec3(0.90, 0.97, 1.0);
    return vec4(min(color, vec3(1)), min(tint + shining, 1.0));
}

// The base is cut off, so its sides fade out toward the bottom, as if it goes on. Below that, there are outlines of
// it that are fainter and farther apart. This is how much there is of the sides and of the outlines.
vec2 fading() {
    highp float down = (fade.y - spot.z) / max(fade.y - fade.x, 1e-6); // from 0 to 1
    highp float pixel = max(fwidth(down), 1e-5);
    if (fade.y <= fade.x || down <= 0.0 || abs(normal.z) > 0.5) return vec2(1, 0);
    float line = 0.0;
    for (int i = 0; i < 4; i++) {
        line = max(line, ECHOES[i].y * clamp(1.1 - abs(down - ECHOES[i].x) / pixel, 0.0, 1.0));
    }
    // The outlines would run together from far away.
    return vec2(1.0 - smoothstep(0.0, 0.7, down), line * (1.0 - smoothstep(0.04, 0.1, pixel)));
}

// What a picture of a layer has here, with about as much of the sides of its boxes as would be in view
vec4 flattened(highp float size) {
    highp vec4 found = texture(sheet, (spot.xy - whole.xy) / whole.z);
    float cover = has_colors ? found.a : found.r;
    vec3 color = has_colors && cover > 0.0 ? found.rgb / cover : shaded.rgb;
    // Boxes face every way, so on average this much of the width of their sides is in view. They are at least a pixel
    // wide, as in the vertex shader.
    highp float side = min(0.64 * sides.x * length(toward.xy) / max(abs(toward.z), 1e-6) / max(sides.y, size), 4.0);
    float top = is_under ? 0.0 : 1.0;
    // The sides are darker, as LIGHT is in the vertex shader. Shiny ones reflect less from above.
    color *= (top + (shine > 0.0 ? 0.35 : 0.62) * side) / (top + side);
    return vec4(color, min(cover * (top + side), 1.0) * smoothstep(0.55 * swap, 0.9 * swap, size));
}

void main() {
    shade = shaded;
    if (swap > 0.0) {
        highp float size = pixel * length(toward);
        if (is_sheet) shade = flattened(size);
        else shade.a *= 1.0 - smoothstep(0.65 * swap, swap, size);
        if (shade.a < 0.002) {
            result = vec4(0);
            return;
        }
    }
    vec2 left = fading();
    vec4 outline = vec4(GLOW, 1) * left.y * shade.a;
    float cover = shade.a * left.x;
    if (shine == 0.0) {
        result = max(vec4(shade.rgb, 1) * cover, outline);
        return;
    }
    vec3 view = normalize(toward);
    vec3 facing = normalize(normal);
    if (clear > 0.0) {
        result = glass(view, facing) * clear;
        return;
    }
    vec3 part = reflected(view, facing);
    vec3 light = surroundings(view, facing);
    result = max(vec4(encoded(part * light * open(facing)) + dither(), 1) * cover, outline);
}
