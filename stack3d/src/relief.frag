#version 300 es
// How high up the layer goes, as the square root of its part of the whole height. That has smaller
// steps lower down, where the layers are thinner.
precision highp float;

uniform float height;
out vec4 result;

void main() {
    result = vec4(height);
}
