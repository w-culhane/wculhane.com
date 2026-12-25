#version 300 es
// How much of each pixel a box covers, which adds up to how much all of them do.
precision highp float;

flat in vec4 sides;
flat in vec3 paint;
uniform bool has_colors; // or only one channel for how much is covered
out vec4 result;

void main() {
    vec2 inside = clamp(min(gl_FragCoord.xy + 0.5, sides.zw) - max(gl_FragCoord.xy - 0.5, sides.xy), 0.0, 1.0);
    float cover = inside.x * inside.y;
    result = has_colors ? vec4(paint, 1) * cover : vec4(cover);
}
