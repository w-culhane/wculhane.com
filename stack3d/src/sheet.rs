//! Pictures of crowded layers from straight above, to draw instead of their boxes where those are
//! too small to tell apart.

use crate::geometry::Rect;

use web_sys::{
    WebGl2RenderingContext as Gl, WebGlFramebuffer, WebGlProgram, WebGlTexture,
    WebGlUniformLocation,
};

pub const UNIT: u32 = 2; // of the texture for the shader
pub const LEAST: usize = 4096; // boxes that a batch has to have
/// How large a pixel is on the page where boxes are gone, times the size of one in the picture
const SWAP: f32 = 1.5;
/// How much of that it is where the pictures are gone, as in shader.frag
pub const GONE: f32 = 0.55;
/// How tall boxes have to be to always draw them, as a part of how long they are
const UPRIGHT: f32 = 0.8;
/// The most pictures of a layer to stack up, so that its sides show at low angles
const SLICES: f32 = 4.;

/// Whether most boxes are about as tall as they are long, such as vias. Those make up columns, which would turn into
/// stripes from the side.
pub fn is_upright(boxes: &[Rect], height: f32) -> bool {
    let long: f32 = boxes.iter().map(|r| r[2].max(r[3])).sum();
    height * boxes.len() as f32 > UPRIGHT * long
}

/// How many pictures to stack up for a layer that is this many pixels tall from the side
pub fn slices(tall: f32) -> usize {
    tall.ceil().clamp(1., SLICES) as usize
}

pub struct Painter {
    pub program: WebGlProgram,
    frame: WebGlFramebuffer,
    region: Option<WebGlUniformLocation>,
    has_colors: Option<WebGlUniformLocation>,
    pixels: i32, // along each side of a picture
    sharp: f32,  // how many samples to take at low angles
}

impl Painter {
    pub fn new(gl: &Gl, program: WebGlProgram, pixels: i32) -> Result<Painter, String> {
        gl.use_program(Some(&program));
        let size = gl.get_uniform_location(&program, "pixels");
        gl.uniform1f(size.as_ref(), pixels as f32);
        let has_sharp = matches!(
            gl.get_extension("EXT_texture_filter_anisotropic"),
            Ok(Some(_))
        );
        Ok(Painter {
            frame: gl.create_framebuffer().ok_or("no framebuffer")?,
            region: gl.get_uniform_location(&program, "region"),
            has_colors: gl.get_uniform_location(&program, "has_colors"),
            sharp: if has_sharp { 4. } else { 0. },
            pixels,
            program,
        })
    }

    /// How large a pixel is on the page where only the pictures are left
    pub fn swap(&self, region: [f32; 3]) -> f32 {
        SWAP * region[2] / self.pixels as f32
    }

    /// Make a picture and get ready to draw boxes in it.
    pub fn start(&self, gl: &Gl, [x, y, size]: [f32; 3], colors: bool) -> Option<WebGlTexture> {
        const MAX_ANISOTROPY: u32 = 0x84FE;
        let texture = gl.create_texture()?;
        gl.active_texture(Gl::TEXTURE0 + UNIT);
        gl.bind_texture(Gl::TEXTURE_2D, Some(&texture));
        let format = if colors { Gl::RGBA8 } else { Gl::R8 };
        let levels = self.pixels.ilog2() as i32 + 1; // down to one pixel
        gl.tex_storage_2d(Gl::TEXTURE_2D, levels, format, self.pixels, self.pixels);
        for (name, value) in [
            (Gl::TEXTURE_MIN_FILTER, Gl::LINEAR_MIPMAP_LINEAR),
            (Gl::TEXTURE_MAG_FILTER, Gl::LINEAR),
            (Gl::TEXTURE_WRAP_S, Gl::CLAMP_TO_EDGE),
            (Gl::TEXTURE_WRAP_T, Gl::CLAMP_TO_EDGE),
        ] {
            gl.tex_parameteri(Gl::TEXTURE_2D, name, value as i32);
        }
        if self.sharp > 0. {
            gl.tex_parameterf(Gl::TEXTURE_2D, MAX_ANISOTROPY, self.sharp);
        }
        gl.use_program(Some(&self.program));
        gl.bind_framebuffer(Gl::FRAMEBUFFER, Some(&self.frame));
        gl.framebuffer_texture_2d(
            Gl::FRAMEBUFFER,
            Gl::COLOR_ATTACHMENT0,
            Gl::TEXTURE_2D,
            Some(&texture),
            0,
        );
        gl.viewport(0, 0, self.pixels, self.pixels);
        gl.disable(Gl::DEPTH_TEST);
        gl.enable(Gl::BLEND);
        gl.blend_func(Gl::ONE, Gl::ONE);
        gl.clear_color(0., 0., 0., 0.);
        gl.clear(Gl::COLOR_BUFFER_BIT);
        gl.uniform3f(self.region.as_ref(), x, y, size);
        gl.uniform1i(self.has_colors.as_ref(), colors.into());
        Some(texture)
    }

    /// Go back to drawing the view.
    pub fn finish(&self, gl: &Gl) {
        gl.bind_framebuffer(Gl::FRAMEBUFFER, None);
        gl.generate_mipmap(Gl::TEXTURE_2D);
        gl.blend_func(Gl::ONE, Gl::ONE_MINUS_SRC_ALPHA);
        gl.clear_color(0., 0., 0., 1.);
        gl.enable(Gl::DEPTH_TEST);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vias_are_upright_and_wires_are_not() {
        let via = [0., 0., 0.07, 0.07];
        let wire = [0., 0., 5., 0.07];
        assert!(is_upright(&[via, via], 0.12));
        assert!(!is_upright(&[via, wire], 0.14));
        assert!(!is_upright(&[], 1.));
    }

    #[test]
    fn taller_layers_have_more_pictures() {
        assert_eq!([0., 0.5, 1.5, 3., 100.].map(slices), [1, 1, 2, 3, 4]);
    }
}
