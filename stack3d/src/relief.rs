//! Pictures of how high things are from straight above, for darkening what is near taller things. One is of
//! what is around where the viewer looks, and the other is of the whole scene, for what is past that.

use web_sys::{
    WebGl2RenderingContext as Gl, WebGlFramebuffer, WebGlProgram, WebGlTexture,
    WebGlUniformLocation,
};

use crate::geometry::Bounds;

const PIXELS: i32 = 2048; // along each side
const LEVELS: i32 = 12; // down to one pixel
const REACH: f32 = 4.; // the least that it covers, times the distance to the viewer
const MOVE: f32 = 0.125; // how much of its size the view can move before it does, and the steps that it moves by

/// What is in the picture, which only has to be drawn again when that isn't enough
pub struct Contents {
    /// The lowest x and y, and the size
    pub region: [f32; 3],
    pub layers: Vec<bool>,
    pub batches: Vec<bool>,
    pub tiles: Vec<usize>,
}

impl Contents {
    /// Whether this still works for a view that needs others. More tiles than that are fine, since the
    /// ones that are far away come and go with small movements.
    pub fn covers(&self, other: &Contents) -> bool {
        self.region == other.region
            && self.layers == other.layers
            && self.batches == other.batches
            && other.tiles.iter().all(|tile| self.tiles.contains(tile))
    }
}

pub struct Relief {
    pub program: WebGlProgram,
    pub region: Option<WebGlUniformLocation>,
    pub height: Option<WebGlUniformLocation>,
    unit: u32,
    frame: WebGlFramebuffer,
    texture: WebGlTexture,
    pub contents: Option<Contents>,
}

impl Relief {
    /// `unit` is the number of the texture for the shader.
    pub fn new(gl: &Gl, program: WebGlProgram, unit: u32) -> Result<Relief, String> {
        let texture = gl.create_texture().ok_or("no texture")?;
        gl.active_texture(Gl::TEXTURE0 + unit);
        gl.bind_texture(Gl::TEXTURE_2D, Some(&texture));
        // Smaller steps than 256 for the whole height keep it from having bands. Most devices can draw
        // on the first one, and all of them can on the second.
        let is_fine = matches!(gl.get_extension("EXT_color_buffer_float"), Ok(Some(_)));
        let format = if is_fine { Gl::R16F } else { Gl::RGB10_A2 };
        gl.tex_storage_2d(Gl::TEXTURE_2D, LEVELS, format, PIXELS, PIXELS);
        for (name, value) in [
            (Gl::TEXTURE_MIN_FILTER, Gl::LINEAR_MIPMAP_LINEAR),
            (Gl::TEXTURE_MAG_FILTER, Gl::LINEAR),
            (Gl::TEXTURE_WRAP_S, Gl::CLAMP_TO_EDGE),
            (Gl::TEXTURE_WRAP_T, Gl::CLAMP_TO_EDGE),
        ] {
            gl.tex_parameteri(Gl::TEXTURE_2D, name, value as i32);
        }
        let frame = gl.create_framebuffer().ok_or("no framebuffer")?;
        gl.bind_framebuffer(Gl::FRAMEBUFFER, Some(&frame));
        gl.framebuffer_texture_2d(
            Gl::FRAMEBUFFER,
            Gl::COLOR_ATTACHMENT0,
            Gl::TEXTURE_2D,
            Some(&texture),
            0,
        );
        gl.bind_framebuffer(Gl::FRAMEBUFFER, None);
        Ok(Relief {
            region: gl.get_uniform_location(&program, "region"),
            height: gl.get_uniform_location(&program, "height"),
            program,
            unit,
            frame,
            texture,
            contents: None,
        })
    }

    /// Get ready to draw it.
    pub fn start(&self, gl: &Gl, [x, y, size]: [f32; 3]) {
        gl.use_program(Some(&self.program));
        gl.bind_framebuffer(Gl::FRAMEBUFFER, Some(&self.frame));
        gl.viewport(0, 0, PIXELS, PIXELS);
        gl.disable(Gl::DEPTH_TEST);
        gl.disable(Gl::BLEND);
        gl.clear(Gl::COLOR_BUFFER_BIT);
        gl.uniform3f(self.region.as_ref(), x, y, size);
    }

    /// Go back to drawing the view.
    pub fn finish(&self, gl: &Gl) {
        gl.bind_framebuffer(Gl::FRAMEBUFFER, None);
        gl.active_texture(Gl::TEXTURE0 + self.unit);
        gl.bind_texture(Gl::TEXTURE_2D, Some(&self.texture));
        gl.generate_mipmap(Gl::TEXTURE_2D);
        gl.enable(Gl::DEPTH_TEST);
        gl.enable(Gl::BLEND);
    }
}

/// The region with all of a scene, from its width and height
pub fn whole([width, height]: [f32; 2]) -> [f32; 3] {
    let size = width.max(height);
    [(width - size) / 2., (-height - size) / 2., size]
}

/// The region around where the viewer looks to have a picture of, or none from so far away that the one of
/// everything is as good. It stays the same as before while that still works. It moves by enough pixels at
/// once that the smaller versions of the picture also move by whole pixels, so that nothing seems to move in them.
pub fn region(
    [x, y]: [f32; 2],
    distance: f32,
    extent: [f32; 2],
    before: Option<[f32; 3]>,
) -> Option<[f32; 3]> {
    let least = REACH * distance;
    if 2. * least > whole(extent)[2] {
        return None;
    }
    if let Some(old) = before {
        let [a, b, size] = old;
        let limit = MOVE * size;
        let near = (x - a - size / 2.).abs() < limit && (y - b - size / 2.).abs() < limit;
        if near && least < size && size < 3. * least {
            return before;
        }
    }
    let size = 2f32.powf(least.log2().floor() + 1.);
    let step = MOVE * size;
    let snap = |middle: f32| ((middle - size / 2.) / step).round() * step;
    Some([snap(x), snap(y), size])
}

pub fn overlaps([x, y, size]: [f32; 3], bounds: &Bounds) -> bool {
    !bounds.is_empty()
        && bounds.min[0] < x + size
        && bounds.max[0] > x
        && bounds.min[1] < y + size
        && bounds.max[1] > y
}

#[cfg(test)]
mod tests {
    use super::*;

    const SCENE: [f32; 2] = [260., 250.];

    #[test]
    fn far_away_only_needs_the_whole_scene() {
        assert_eq!(whole(SCENE), [0., -255., 260.]);
        assert_eq!(region([130., -125.], 40., SCENE, None), None);
        let near = region([130., -125.], 32., SCENE, None);
        assert!(near.unwrap()[2] <= 260.);
        assert_eq!(region([130., -125.], 33., SCENE, near), None);
    }

    #[test]
    fn close_up_has_what_is_around_the_middle_of_the_view() {
        let at = |x, distance, before| region([x, -100.], distance, SCENE, before).unwrap();
        let near = at(100., 5., None);
        let [x, y, size] = near;
        assert_eq!(size, 32.);
        assert!((x + 16. - 100.).abs() <= 2. && (y + 16. + 100.).abs() <= 2.);
        assert_eq!(at(101., 5.5, Some(near)), near);
        let moved = at(110., 5., Some(near));
        assert!((moved[0] + 16. - 110.).abs() <= 2.);
        // 256 pixels, which are one in the smallest version that is used
        assert_eq!(((moved[0] - x) / 4.).fract(), 0.);
        assert_eq!(at(100., 9., Some(near))[2], 64.);
        assert!(at(100., 2., Some(near))[2] < 32.);
    }

    #[test]
    fn it_always_goes_as_far_as_the_shader_needs() {
        let mut before = None;
        for i in 0..2000 {
            let distance = 1.5 + 30. * (0.5 + 0.5 * (i as f32 * 0.013).sin());
            let target = [
                130. + 90. * (i as f32 * 0.017).cos(),
                -125. + i as f32 * 0.05,
            ];
            before = region(target, distance, SCENE, before);
            let Some([x, y, size]) = before else { continue };
            for (middle, low) in target.into_iter().zip([x, y]) {
                assert!((middle - low).min(low + size - middle) >= 1.5 * distance);
            }
        }
    }

    #[test]
    fn fewer_tiles_are_still_covered() {
        let with = |tiles: &[usize]| Contents {
            region: [0., 0., 32.],
            layers: vec![true],
            batches: vec![],
            tiles: tiles.to_vec(),
        };
        assert!(with(&[1, 2, 3]).covers(&with(&[1, 3])));
        assert!(!with(&[1, 3]).covers(&with(&[1, 2])));
        let hidden = Contents {
            layers: vec![false],
            ..with(&[1])
        };
        assert!(!with(&[1]).covers(&hidden));
    }

    #[test]
    fn a_step_back_does_not_change_the_size_again() {
        let mut now = region([100., -100.], 7.9, SCENE, None);
        now = region([100., -100.], 8.1, SCENE, now);
        assert_eq!(region([100., -100.], 7.9, SCENE, now), now);
    }
}
