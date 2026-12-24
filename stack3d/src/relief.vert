#version 300 es
// Draws the tops of boxes from straight above, for relief.frag.
precision highp float;

layout(location = 0) in vec4 box; // x, y, width, and height

uniform vec3 region; // the lowest x and y, and the size

void main() {
    vec2 corner = vec2(gl_VertexID % 2, gl_VertexID / 2);
    gl_Position = vec4((box.xy + corner * box.zw - region.xy) / region.z * 2.0 - 1.0, 0, 1);
}
