#version 300 es
// Draws the tops of boxes from straight above, with a little around them for sheet.frag.
precision highp float;

layout(location = 0) in vec4 box; // x, y, width, and height
layout(location = 1) in vec3 color;

uniform vec3 region; // the lowest x and y, and the size
uniform float pixels; // along each side of the picture

flat out vec4 sides; // the lowest and highest x and y, in pixels
flat out vec3 paint;

void main() {
    vec2 corner = vec2(gl_VertexID % 2, gl_VertexID / 2);
    sides = (vec4(box.xy, box.xy + box.zw) - region.xyxy) / region.z * pixels;
    paint = color;
    gl_Position = vec4((mix(sides.xy - 0.5, sides.zw + 0.5, corner)) / pixels * 2.0 - 1.0, 0, 1);
}
