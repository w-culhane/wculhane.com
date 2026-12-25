#version 300 es
// Draws the three faces of a box that can face the viewer, or the half of a cylinder and its top. Boxes that are thinner than a pixel are
// drawn a pixel wide and see-through instead, so that they don't flicker.
precision highp float;

layout(location = 0) in vec4 box; // x, y, width, and height
layout(location = 1) in vec3 color;

uniform mat4 matrix;
uniform vec3 eye;
uniform vec2 span; // the bottom and top of the layer
uniform float pixel; // the size of a pixel at a distance of 1
uniform float detail; // the length that has to be large enough to see, or 0
uniform float shine; // or 0 for flat colors
uniform vec3 light; // how much gets to the bottom and top of the sides, and to the top, if it is shiny
uniform mediump float clear; // above 0 for a clear layer
uniform vec2 fade; // the bottom of the base and where it starts to fade out, or the same for others
uniform bool is_round; // whether to draw cylinders
uniform bool is_sheet; // whether the box is part of a picture of the layer from above, and only its top is drawn
uniform float seen; // how many pixels long that is when it starts to show

out vec4 shaded;
out vec3 normal; // to the face
out vec3 within; // where it is from the middle of the box
flat out vec3 half_box;
out vec3 toward; // from the face to the viewer
out float bright; // how much light gets there
out vec3 spot; // where it is

const vec2 CORNERS[6] = vec2[](vec2(-1, -1), vec2(1, -1), vec2(1, 1), vec2(-1, -1), vec2(1, 1), vec2(-1, 1));
const vec3 LIGHT = vec3(0.72, 0.52, 1.0); // on the faces across x, y, and z
const int SIDES = 6; // of the half of a cylinder
const float SIDE = 3.14159265 / float(SIDES);

void main() {
    vec3 low = vec3(box.xy, span.x);
    vec3 half_size = vec3(box.zw, span.y - span.x) / 2.0;
    vec3 middle = low + half_size;
    vec3 facing = mix(vec3(-1), vec3(1), greaterThan(eye, middle));
    vec3 place;
    bool is_top;
    if (is_round) {
        vec2 to_eye = eye.xy - middle.xy;
        float turn = atan(to_eye.y, to_eye.x);
        int id = gl_VertexID - 6 * SIDES;
        is_top = id >= 0;
        vec2 corner = CORNERS[gl_VertexID % 6];
        // The top is a fan of triangles from one of its corners.
        int step = is_top ? (id % 3 == 0 ? 0 : id / 3 + id % 3) : gl_VertexID / 6 + (corner.x > 0.0 ? 1 : 0);
        turn += (float(step) - float(SIDES) / 2.0) * SIDE;
        place = vec3(cos(turn), sin(turn), is_top ? facing.z : corner.y);
        normal = is_top ? vec3(0, 0, facing.z) : vec3(place.xy, 0);
    } else {
        int face = gl_VertexID / 4;
        vec2 corner = vec2(gl_VertexID % 2, gl_VertexID % 4 / 2) * 2.0 - 1.0;
        is_top = face == 2;
        place = face == 0 ? vec3(facing.x, corner) : face == 1 ? vec3(corner.x, facing.y, corner.y) : vec3(corner, facing.z);
        normal = vec3(0);
        normal[face] = facing[face];
    }

    float away = (matrix * vec4(middle + half_size * place, 1)).w;
    // The little more is so that there are no cracks between boxes that touch.
    vec2 wide = max(half_size.xy + 0.03 * pixel * max(away, 0.0), 0.5 * pixel * max(away, 0.0));
    // Both corners of an edge can be at different distances, so this has to be from the middle.
    float size = pixel * max((matrix * vec4(middle, 1)).w, 0.0);
    vec2 even = max(half_size.xy, 0.5 * size);
    vec2 part = half_size.xy / even;

    if (is_sheet) {
        wide = half_size.xy;
        part = vec2(1);
    }
    vec3 point = middle + vec3(wide, half_size.z) * place;
    gl_Position = matrix * vec4(point, 1);
    // The top hides the sides that face away from the viewer, unless it is clear or fades out. Neither needs its bottom.
    if ((clear > 0.0 || fade.y > fade.x) && (normal.z < 0.0 || dot(abs(normal), abs(eye - middle) - half_size) < 0.0)) gl_Position = vec4(2, 2, 2, 1);
    shaded = vec4(shine > 0.0 ? color : color * dot(normal * normal, LIGHT), part.x * part.y);
    toward = eye - point;
    within = half_size * place;
    half_box = half_size;
    spot = point;
    bright = is_top ? light.z : place.z > 0.0 ? light.y : light.x;
    // Details fade in, so that they don't appear all at once.
    if (detail > 0.0) shaded.a *= smoothstep(seen, 2.0 * seen, detail / (pixel * distance(eye, middle)));
}
