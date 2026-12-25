//! Draws a scene with WebGL2.
//!
//! The camera is always above, so solid boxes are drawn from the highest layer to the lowest, which skips
//! the shading of what is hidden. Then the rest is drawn from the lowest to the highest. That way, the
//! see-through boxes of things that are thinner than a pixel blend with what is under them.
//!
//! Crowded layers have a picture from above (sheet.rs), which is drawn instead of their boxes from far away.

use std::cell::Cell;
use std::collections::HashMap;

use js_sys::Float32Array;
use web_sys::{
    WebGl2RenderingContext as Gl, WebGlBuffer, WebGlProgram, WebGlShader, WebGlTexture,
    WebGlUniformLocation,
};

use crate::camera::{Camera, Sight};
use crate::geometry::{Bounds, Grid, Rect, sort};
use crate::relief::{Contents, Relief, overlaps, region, whole};
use crate::scene::{FLOOR, Kind, Layer, Place, Places, exposure, flip, light, linear};
use crate::sheet::{self, Painter};

/// Two triangles for each of three faces, which have four corners each
const CORNERS: [u8; 18] = [0, 1, 2, 2, 1, 3, 4, 5, 6, 6, 5, 7, 8, 9, 10, 10, 9, 11];
const ROUND_VERTICES: i32 = 66; // for each of six sides, and ten triangles for the top
const ROUND: f32 = 4.; // how many pixels wide things have to be to look round
const RECT_BYTES: i32 = 16;
const COLOR_BYTES: i32 = 4;
const SEEN: f32 = 0.7; // how many pixels long details are when they start to fade in
const AHEAD: f32 = 4.; // how many times farther away than that to have tiles ready
const BUILDS: usize = 60; // the most tiles to fill in for a frame
const CLEAR: f32 = 4.; // how far it is zoomed in when clear layers are gone. They are all there at half of that.
const NEAR: f32 = 0.2; // how far out of a clear layer to be for all of it to show, as part of how far away the focus is
const APART: f32 = 2.; // steps of depth between layers that are at the same height
const FADED: f32 = 0.75; // how much of the base under everything fades out toward the bottom
const PREPARED: usize = 20; // the most to fill in ahead at once

type Error = String;

/// Boxes on one layer, sorted by tile
struct Batch {
    layer: usize,
    rects: WebGlBuffer,
    colors: Option<WebGlBuffer>,
    starts: Vec<u32>,
    bounds: Vec<Bounds>,
    thinnest: f32,
    /// Tiles are left out where this length is too small to see. 0 is for never.
    detail: f32,
    /// A picture of them from above, once it is made
    sheet: Option<WebGlTexture>,
    width: f32, // of most of them
    upright: bool,
}

/// How to draw some boxes
#[derive(Clone, Copy, PartialEq)]
struct How {
    /// Nothing under them shows through, so they can be drawn before that.
    opaque: bool,
    /// They hide what is behind them.
    solid: bool,
    round: bool,
}

/// Boxes that are next to each other in a buffer, from the first one to before the last, to draw together
type Run = (u32, u32, How);

/// The inside of what is repeated in one tile
struct Inside {
    rects: WebGlBuffer,
    starts: Vec<u32>, // of each layer
}

/// What the last frame had, without the pictures of heights
#[derive(Clone, Copy, Default)]
pub struct Drawn {
    pub boxes: u32,
    pub triangles: u32,
    pub calls: u32,
    pub sheets: u32,
}

pub struct Renderer {
    gl: Gl,
    program: WebGlProgram,
    relief: Relief,                       // around where the viewer looks
    all_relief: Relief,                   // of everything
    region: Option<WebGlUniformLocation>, // of the first one
    focus: Option<WebGlUniformLocation>,
    highest: Option<WebGlUniformLocation>,
    matrix: Option<WebGlUniformLocation>,
    eye: Option<WebGlUniformLocation>,
    span: Option<WebGlUniformLocation>,
    pixel: Option<WebGlUniformLocation>,
    size: Option<WebGlUniformLocation>, // of the detail
    shine: Option<WebGlUniformLocation>,
    light: Option<WebGlUniformLocation>,
    lamp: Option<WebGlUniformLocation>,
    clear: Option<WebGlUniformLocation>,
    round: Option<WebGlUniformLocation>,
    reflecting: Option<WebGlUniformLocation>,
    fade: Option<WebGlUniformLocation>,
    is_sheet: Option<WebGlUniformLocation>,
    has_colors: Option<WebGlUniformLocation>,
    swap: Option<WebGlUniformLocation>,
    sides: Option<WebGlUniformLocation>,
    is_under: Option<WebGlUniformLocation>,
    painter: Painter,
    cells: WebGlBuffer, // of the grid
    extent: [f32; 2],   // of the ground
    area: f32,
    grid: Grid,
    pub layers: Vec<Layer>,
    batches: Vec<Batch>,
    pub kinds: Vec<Kind>,
    places: Places,
    detail: f32,      // of the kinds
    inside: [f32; 2], // the lowest and highest z of them, before stretching
    insides: HashMap<usize, Inside>,
    pub stretch: f32,
    drawn: Cell<Drawn>,
    pub reflects: bool, // the long lights
}

fn compile(gl: &Gl, kind: u32, source: &str) -> Result<WebGlShader, Error> {
    let shader = gl.create_shader(kind).ok_or("no shader")?;
    gl.shader_source(&shader, source);
    gl.compile_shader(&shader);
    if gl
        .get_shader_parameter(&shader, Gl::COMPILE_STATUS)
        .is_truthy()
    {
        Ok(shader)
    } else {
        Err(gl.get_shader_info_log(&shader).unwrap_or_default())
    }
}

fn link(gl: &Gl, vertex: &str, fragment: &str) -> Result<WebGlProgram, Error> {
    let program = gl.create_program().ok_or("no program")?;
    for (kind, source) in [(Gl::VERTEX_SHADER, vertex), (Gl::FRAGMENT_SHADER, fragment)] {
        let shader = compile(gl, kind, source)?;
        gl.attach_shader(&program, &shader);
        gl.delete_shader(Some(&shader));
    }
    gl.link_program(&program);
    if gl
        .get_program_parameter(&program, Gl::LINK_STATUS)
        .is_truthy()
    {
        Ok(program)
    } else {
        Err(gl.get_program_info_log(&program).unwrap_or_default())
    }
}

fn upload(gl: &Gl, rects: &[Rect]) -> Result<WebGlBuffer, Error> {
    let buffer = gl.create_buffer().ok_or("no buffer")?;
    gl.bind_buffer(Gl::ARRAY_BUFFER, Some(&buffer));
    // SAFETY: nothing allocates while this view of the memory is in use.
    let data = unsafe { Float32Array::view(rects.as_flattened()) };
    gl.buffer_data_with_array_buffer_view(Gl::ARRAY_BUFFER, &data, Gl::STATIC_DRAW);
    Ok(buffer)
}

impl Renderer {
    /// `sheet` is how many pixels the pictures of crowded layers have along each side.
    pub fn new(
        gl: Gl,
        [width, height]: [f32; 2],
        tile: f32,
        sheet: i32,
    ) -> Result<Renderer, Error> {
        let program = link(
            &gl,
            include_str!("shader.vert"),
            include_str!("shader.frag"),
        )?;
        let flat = link(
            &gl,
            include_str!("relief.vert"),
            include_str!("relief.frag"),
        )?;
        let relief = Relief::new(&gl, flat.clone(), 0)?;
        let all_relief = Relief::new(&gl, flat, 1)?;
        let painter = link(&gl, include_str!("sheet.vert"), include_str!("sheet.frag"))?;
        let painter = Painter::new(&gl, painter, sheet)?;
        let grid = Grid::new(width, height, tile);
        let cells: Vec<Rect> = (0..grid.len()).map(|tile| grid.cell(tile)).collect();
        let cells = upload(&gl, &cells)?;
        gl.use_program(Some(&program));
        for location in 0..2 {
            gl.vertex_attrib_divisor(location, 1);
        }
        gl.enable_vertex_attrib_array(0);
        let corners = gl.create_buffer().ok_or("no buffer")?;
        gl.bind_buffer(Gl::ELEMENT_ARRAY_BUFFER, Some(&corners));
        gl.buffer_data_with_u8_array(Gl::ELEMENT_ARRAY_BUFFER, &CORNERS, Gl::STATIC_DRAW);
        gl.enable(Gl::DEPTH_TEST);
        gl.enable(Gl::POLYGON_OFFSET_FILL);
        gl.enable(Gl::BLEND);
        gl.blend_func(Gl::ONE, Gl::ONE_MINUS_SRC_ALPHA);
        gl.clear_color(0., 0., 0., 1.);
        let uniform = |name| gl.get_uniform_location(&program, name);
        gl.uniform1f(uniform("seen").as_ref(), SEEN);
        gl.uniform1i(uniform("heights").as_ref(), 0);
        gl.uniform1i(uniform("all_heights").as_ref(), 1);
        gl.uniform1i(uniform("sheet").as_ref(), sheet::UNIT as i32);
        let [x, y, size] = whole([width, height]);
        gl.uniform3f(uniform("whole").as_ref(), x, y, size);
        Ok(Renderer {
            matrix: uniform("matrix"),
            eye: uniform("eye"),
            span: uniform("span"),
            pixel: uniform("pixel"),
            size: uniform("detail"),
            shine: uniform("shine"),
            light: uniform("light"),
            lamp: uniform("lamp"),
            clear: uniform("clear"),
            round: uniform("is_round"),
            reflecting: uniform("is_reflecting"),
            fade: uniform("fade"),
            is_sheet: uniform("is_sheet"),
            has_colors: uniform("has_colors"),
            swap: uniform("swap"),
            sides: uniform("sides"),
            is_under: uniform("is_under"),
            painter,
            cells,
            region: uniform("region"),
            focus: uniform("focus"),
            highest: uniform("highest"),
            relief,
            all_relief,
            program,
            extent: [width, height],
            area: width * height,
            grid,
            layers: vec![],
            batches: vec![],
            kinds: vec![],
            places: Places::default(),
            detail: 0.,
            inside: [0.; 2],
            insides: HashMap::new(),
            stretch: 1.,
            drawn: Cell::default(),
            reflects: true,
            gl,
        })
    }

    /// The lowest z of anything that is shown, and the highest of anything that isn't clear, or 0 if
    /// that is lower or higher. Hiding what is on top doesn't move the camera.
    pub fn ends(&self) -> [f32; 2] {
        let shown = self.layers.iter().filter(|l| l.visible);
        let lowest = shown.map(|l| l.bottom).fold(0., f32::min);
        let solid = self.layers.iter().filter(|l| !l.clear);
        let highest = solid.map(|l| l.top).fold(0., f32::max);
        [lowest * self.stretch, highest * self.stretch]
    }

    /// The lowest z of anything on the base, shown or not
    pub fn low(&self) -> f32 {
        let on = self.layers.iter().filter(|l| !l.base && !l.clear);
        on.map(|l| l.bottom).fold(0., f32::min) * self.stretch
    }

    /// The boxes are from a layout, where y points down. The colors are one for each box, as bytes
    /// of red, green, blue, and one that isn't used, or none to have the color of the layer.
    pub fn add_boxes(
        &mut self,
        layer: usize,
        boxes: &[f32],
        colors: &[u32],
        detail: f32,
    ) -> Result<(), Error> {
        let rects: Vec<Rect> = boxes.as_chunks().0.iter().map(|&b| flip(b)).collect();
        self.layers[layer].cover += rects.iter().map(|r| r[2] * r[3]).sum::<f32>() / self.area;
        let sorted = sort(&self.grid, &rects);
        let order = || sorted.order.iter().map(|&i| i as usize);
        let in_order: Vec<Rect> = order().map(|i| rects[i]).collect();
        let colors = if colors.is_empty() {
            None
        } else {
            let bytes: Vec<u8> = order().flat_map(|i| colors[i].to_le_bytes()).collect();
            let buffer = self.gl.create_buffer().ok_or("no buffer")?;
            self.gl.bind_buffer(Gl::ARRAY_BUFFER, Some(&buffer));
            self.gl
                .buffer_data_with_u8_array(Gl::ARRAY_BUFFER, &bytes, Gl::STATIC_DRAW);
            Some(buffer)
        };
        self.batches.push(Batch {
            layer,
            rects: upload(&self.gl, &in_order)?,
            colors,
            thinnest: rects
                .iter()
                .map(|r| r[2].min(r[3]))
                .fold(f32::INFINITY, f32::min),
            starts: sorted.starts,
            bounds: sorted.bounds,
            detail,
            sheet: None,
            upright: {
                let Layer { bottom, top, .. } = self.layers[layer];
                sheet::is_upright(&rects, top - bottom)
            },
            width: rects.iter().map(|r| r[2].min(r[3])).sum::<f32>() / rects.len() as f32,
        });
        Ok(())
    }

    /// Add what is repeated to how much each layer covers, or take it away with -1.
    fn cover_places(&mut self, times: f32) {
        for place in &self.places.items {
            for &(layer, [_, _, w, h]) in &self.kinds[usize::from(place.kind)].shapes {
                self.layers[layer].cover += times * w * h / self.area;
            }
        }
    }

    pub fn set_places(&mut self, places: &[Place], detail: f32) {
        self.cover_places(-1.);
        self.places = Places::new(&self.grid, &self.kinds, places);
        self.cover_places(1.);
        self.detail = detail;
        let used = || {
            let shapes = self.kinds.iter().flat_map(|kind| &kind.shapes);
            shapes.map(|&(layer, _)| &self.layers[layer])
        };
        self.inside = [
            used().map(|layer| layer.bottom).fold(0., f32::min),
            used().map(|layer| layer.top).fold(0., f32::max),
        ];
        for (_, inside) in self.insides.drain() {
            self.gl.delete_buffer(Some(&inside.rects));
        }
    }

    /// Draw a frame. This returns whether some of the detail still has to be filled in, which the
    /// next frame does.
    pub fn draw(&mut self, camera: &Camera, width: i32, height: i32) -> Result<bool, Error> {
        self.drawn.take();
        let sight = camera.sight();
        let mut tiles = self.close(camera, &sight, 1.);
        let heights = self.place_heights();
        tiles.retain(|&tile| sight.sees(&self.places.bounds[tile], heights));
        let unfinished = self.fill_in(&tiles, BUILDS)?;
        tiles.retain(|tile| self.insides.contains_key(tile));

        self.draw_sheets()?;
        let order = self.order();
        self.draw_relief(camera, &sight, &order);

        let gl = &self.gl;
        gl.viewport(0, 0, width, height);
        gl.depth_mask(true);
        gl.clear(Gl::COLOR_BUFFER_BIT | Gl::DEPTH_BUFFER_BIT);
        gl.uniform_matrix4fv_with_f32_array(self.matrix.as_ref(), false, &sight.matrix);
        gl.uniform3fv_with_f32_array(self.eye.as_ref(), &sight.eye);
        gl.uniform3fv_with_f32_array(self.lamp.as_ref(), &camera.lamp());
        gl.uniform1f(self.pixel.as_ref(), camera.pixel());
        let [x, y] = camera.target();
        gl.uniform3f(self.focus.as_ref(), x, y, camera.distance());
        gl.uniform1i(self.reflecting.as_ref(), self.reflects.into());
        gl.uniform1f(self.highest.as_ref(), self.highest() * self.stretch);

        let exposure = exposure(&self.layers);
        let (cut, low) = (self.ends()[0], self.low());
        let mut ground = Bounds::EMPTY;
        ground.add(&flip([0., 0., self.extent[0], self.extent[1]]));
        let runs: Vec<Vec<Run>> = (self.batches.iter())
            .map(|batch| self.runs(batch, camera.pixel(), &sight))
            .collect();
        let far = self.far(&sight, camera.pixel());
        let tall = camera.pitch().cos() / (camera.pixel() * camera.distance());
        // Where boxes on two layers are at the same depth, the lower layer shows.
        let put_back = |place: usize| gl.polygon_offset(0., APART * place as f32);
        gl.disable(Gl::BLEND);
        for (place, &layer) in order.iter().enumerate().rev() {
            put_back(place);
            let mut has_opaque = (self.batches.iter().zip(&runs))
                .filter(|(batch, _)| batch.layer == layer)
                .flat_map(|(_, runs)| runs);
            if has_opaque.any(|(.., how)| how.opaque) {
                self.start_layer(layer, 0., exposure, [cut, low]);
                self.draw_batches(layer, true, &runs, &far, tall);
            }
        }
        gl.enable(Gl::BLEND);
        for (place, layer) in order.into_iter().enumerate() {
            put_back(place);
            let Layer {
                bottom,
                top,
                shine,
                visible,
                clear,
                round,
                ..
            } = self.layers[layer];
            // It is in front of everything, so it doesn't need the depth either.
            let fade = if clear {
                let heights = [bottom, top].map(|z| z * self.stretch);
                let outside = sight.distance_to(&ground, heights) / camera.distance();
                (CLEAR / camera.level() - 1.)
                    .min(outside / NEAR)
                    .clamp(0., 1.)
            } else {
                0.
            };
            if !visible || clear && (fade == 0. || shine == 0.) {
                continue;
            }
            if clear {
                gl.disable(Gl::DEPTH_TEST);
            }
            self.start_layer(layer, fade, exposure, [cut, low]);
            self.draw_batches(layer, false, &runs, &far, tall);
            gl.uniform1f(self.size.as_ref(), self.detail);
            for tile in &tiles {
                let inside = &self.insides[tile];
                let away = sight.distance_to(&self.places.bounds[*tile], heights);
                self.draw_run(
                    &inside.rects,
                    None,
                    inside.starts[layer],
                    inside.starts[layer + 1],
                    round && self.detail > ROUND * camera.pixel() * away,
                );
            }
            if clear {
                gl.enable(Gl::DEPTH_TEST);
            }
        }
        Ok(unfinished)
    }

    /// Set what is the same for everything on a layer. `clear` is how much to show of one that is clear, or
    /// 0, and `ends` are the lowest z of anything that is shown and of anything on the base.
    fn start_layer(&self, layer: usize, clear: f32, exposure: f32, [cut, low]: [f32; 2]) {
        let gl = &self.gl;
        let Layer {
            bottom,
            top,
            color,
            paint,
            shine,
            base,
            cover,
            ..
        } = self.layers[layer];
        gl.uniform1f(self.clear.as_ref(), clear);
        let whole = if base { cut + FADED * (low - cut) } else { cut };
        gl.uniform2f(self.fade.as_ref(), cut, whole);
        gl.uniform2f(
            self.span.as_ref(),
            bottom * self.stretch,
            top * self.stretch,
        );
        let mut color = paint.unwrap_or(color);
        if shine > 0. {
            color = linear(color);
            let [low, high] = [bottom, top].map(|z| exposure * light(&self.layers, z));
            // What hides everything under it is as wide as the scene, so its sides are in the open.
            let sides = if cover < FLOOR {
                [low, high]
            } else {
                [exposure; 2]
            };
            gl.uniform3f(self.light.as_ref(), sides[0], sides[1], high);
        }
        gl.uniform1f(self.shine.as_ref(), shine);
        let [r, g, b] = color;
        gl.vertex_attrib3f(1, r, g, b);
    }

    /// Draw the boxes on a layer that nothing shows through, or the rest of them.
    fn draw_batches(
        &self,
        layer: usize,
        opaque: bool,
        runs: &[Vec<Run>],
        far: &[(usize, usize)],
        tall: f32,
    ) {
        for (batch, runs) in self.batches.iter().zip(runs) {
            if batch.layer != layer {
                continue;
            }
            let swap = if batch.sheet.is_some() {
                self.painter.swap(whole(self.extent))
            } else {
                0.
            };
            self.gl.uniform1f(self.swap.as_ref(), swap);
            self.gl.uniform1f(self.size.as_ref(), batch.detail);
            if !opaque && swap > 0. {
                self.draw_sheet(batch, far, tall);
            }
            let paint = self.layers[layer].paint;
            let colors = batch.colors.as_ref().filter(|_| paint.is_none());
            for &(from, to, how) in runs.iter().filter(|(.., how)| how.opaque == opaque) {
                self.gl.depth_mask(how.solid);
                self.draw_run(&batch.rects, colors, from, to, how.round);
            }
        }
        self.gl.uniform1f(self.swap.as_ref(), 0.);
        self.gl.depth_mask(true);
    }

    /// Make the pictures of the layers that have a lot on them.
    fn draw_sheets(&mut self) -> Result<(), Error> {
        let gl = &self.gl;
        let mut has_new = false;
        for batch in &mut self.batches {
            let Layer { base, clear, .. } = self.layers[batch.layer];
            let count = batch.starts[batch.starts.len() - 1];
            let is_crowded = count as usize >= sheet::LEAST && batch.detail == 0. && !batch.upright;
            if batch.sheet.is_some() || base || clear || !is_crowded {
                continue;
            }
            let has_colors = batch.colors.is_some();
            let texture = self.painter.start(gl, whole(self.extent), has_colors);
            batch.sheet = Some(texture.ok_or("no texture")?);
            gl.bind_buffer(Gl::ARRAY_BUFFER, Some(&batch.rects));
            gl.vertex_attrib_pointer_with_i32(0, 4, Gl::FLOAT, false, 0, 0);
            if let Some(colors) = &batch.colors {
                gl.bind_buffer(Gl::ARRAY_BUFFER, Some(colors));
                gl.enable_vertex_attrib_array(1);
                gl.vertex_attrib_pointer_with_i32(1, 3, Gl::UNSIGNED_BYTE, true, COLOR_BYTES, 0);
            }
            gl.draw_arrays_instanced(Gl::TRIANGLE_STRIP, 0, 4, count as i32);
            gl.disable_vertex_attrib_array(1);
            self.painter.finish(gl);
            has_new = true;
        }
        if has_new {
            gl.use_program(Some(&self.program));
        }
        Ok(())
    }

    /// The tiles in view that need the pictures of layers, from the first ones to before the last ones
    fn far(&self, sight: &Sight, pixel: f32) -> Vec<(usize, usize)> {
        let mut far: Vec<(usize, usize)> = vec![];
        if !self.batches.iter().any(|batch| batch.sheet.is_some()) {
            return far;
        }
        let least = sheet::GONE * self.painter.swap(whole(self.extent));
        let heights = [0., self.highest() * self.stretch];
        for tile in 0..self.grid.len() {
            let mut bounds = Bounds::EMPTY;
            bounds.add(&self.grid.cell(tile));
            let most = pixel * (sight.distance_to(&bounds, heights) + bounds.across(heights));
            if most <= least || !sight.sees(&bounds, heights) {
                continue;
            }
            match far.last_mut() {
                Some((_, to)) if *to == tile => *to += 1,
                _ => far.push((tile, tile + 1)),
            }
        }
        far
    }

    /// Draw the picture of a layer in the tiles where some of its boxes are too small.
    /// `tall` is about how many pixels tall something with a height of 1 looks.
    fn draw_sheet(&self, batch: &Batch, far: &[(usize, usize)], tall: f32) {
        let gl = &self.gl;
        let Layer {
            bottom, top, paint, ..
        } = self.layers[batch.layer];
        let heights = [bottom, top].map(|z| z * self.stretch);
        gl.active_texture(Gl::TEXTURE0 + sheet::UNIT);
        gl.bind_texture(Gl::TEXTURE_2D, batch.sheet.as_ref());
        gl.uniform1i(self.is_sheet.as_ref(), 1);
        gl.uniform1i(
            self.has_colors.as_ref(),
            (batch.colors.is_some() && paint.is_none()).into(),
        );
        gl.uniform1i(self.round.as_ref(), 0);
        gl.depth_mask(false);
        gl.bind_buffer(Gl::ARRAY_BUFFER, Some(&self.cells));
        let height = heights[1] - heights[0];
        let slices = sheet::slices(height * tall);
        let step = height / slices as f32;
        gl.uniform2f(self.sides.as_ref(), step, batch.width);
        if !far.is_empty() {
            let mut drawn = self.drawn.get();
            drawn.sheets += 1;
            self.drawn.set(drawn);
        }
        for slice in (0..slices).rev() {
            gl.uniform1i(self.is_under.as_ref(), i32::from(slice > 0));
            let z = heights[1] - step * slice as f32;
            gl.uniform2f(self.span.as_ref(), heights[0], z);
            for &(from, to) in far {
                let start = from as i32 * RECT_BYTES;
                gl.vertex_attrib_pointer_with_i32(0, 4, Gl::FLOAT, false, 0, start);
                // Only the top, which is the last of the faces
                let count = (to - from) as i32;
                gl.draw_elements_instanced_with_i32(Gl::TRIANGLES, 6, Gl::UNSIGNED_BYTE, 12, count);
                self.count(0, 2 * count as u32);
            }
        }
        gl.uniform1i(self.is_sheet.as_ref(), 0);
    }

    /// The layers in the order to draw them, from the lowest and with the clear ones last
    fn order(&self) -> Vec<usize> {
        let mut order: Vec<usize> = (0..self.layers.len()).collect();
        order.sort_by(|&a, &b| {
            let [a, b] = [a, b].map(|i| &self.layers[i]);
            (a.clear.cmp(&b.clear)).then(a.bottom.total_cmp(&b.bottom))
        });
        order
    }

    /// Update the pictures of the heights, if they aren't still right. Only shiny layers use them.
    fn draw_relief(&mut self, camera: &Camera, sight: &Sight, order: &[usize]) {
        let is_used = |layer: &Layer| layer.visible && layer.shine > 0.;
        if !self.layers.iter().any(is_used) {
            return;
        }
        self.draw_all_relief(order);
        let layers = &self.layers;
        let before = self.relief.contents.as_ref().map(|now| now.region);
        let around = region(camera.target(), camera.distance(), self.extent, before);
        let Some(region) = around else {
            return;
        };
        let pixel = SEEN * camera.pixel() * camera.distance();
        let mut tiles = self.close(camera, sight, 1.);
        tiles.retain(|tile| {
            self.insides.contains_key(tile) && overlaps(region, &self.places.bounds[*tile])
        });
        let mut contents = Contents {
            region,
            layers: layers.iter().map(|l| l.visible && !l.clear).collect(),
            batches: (self.batches.iter())
                .map(|batch| batch.detail == 0. || batch.detail > pixel)
                .collect(),
            tiles,
        };
        if let Some(now) = &self.relief.contents {
            if now.covers(&contents) {
                return;
            }
            // Turning back and forth would otherwise keep swapping some of them.
            if now.region == region {
                let more = now
                    .tiles
                    .iter()
                    .filter(|tile| !contents.tiles.contains(tile));
                let more: Vec<usize> = more.copied().collect();
                contents.tiles.extend(more);
            }
        }

        self.paint_relief(&self.relief, &contents, order);
        let [x, y, size] = region;
        self.gl.uniform3f(self.region.as_ref(), x, y, size);
        self.relief.contents = Some(contents);
    }

    /// The one of everything leaves out what is too small to see from far away, so moving never changes it.
    fn draw_all_relief(&mut self, order: &[usize]) {
        let contents = Contents {
            region: whole(self.extent),
            layers: (self.layers.iter())
                .map(|l| l.visible && !l.clear)
                .collect(),
            batches: self.batches.iter().map(|b| b.detail == 0.).collect(),
            tiles: vec![],
        };
        let now = self.all_relief.contents.as_ref();
        if !now.is_some_and(|now| now.covers(&contents)) {
            self.paint_relief(&self.all_relief, &contents, order);
            self.all_relief.contents = Some(contents);
        }
    }

    /// Draw a picture of the heights of some contents.
    fn paint_relief(&self, relief: &Relief, contents: &Contents, order: &[usize]) {
        let (gl, region) = (&self.gl, contents.region);
        let highest = self.highest();
        relief.start(gl, region);
        for &layer in order.iter().filter(|&&layer| contents.layers[layer]) {
            let height = (self.layers[layer].top.max(0.) / highest).sqrt();
            gl.uniform1f(relief.height.as_ref(), height);
            for (batch, _) in (self.batches.iter().zip(&contents.batches))
                .filter(|(batch, is_seen)| batch.layer == layer && **is_seen)
            {
                for (tile, ends) in batch.starts.windows(2).enumerate() {
                    if overlaps(region, &batch.bounds[tile]) {
                        self.draw_tops(&batch.rects, ends[0], ends[1]);
                    }
                }
            }
            for tile in &contents.tiles {
                let Inside { rects, starts } = &self.insides[tile];
                self.draw_tops(rects, starts[layer], starts[layer + 1]);
            }
        }
        relief.finish(gl);
        gl.use_program(Some(&self.program));
    }

    /// The lowest and highest z of anything that is repeated
    fn place_heights(&self) -> [f32; 2] {
        [self.inside[0], self.inside[1]].map(|z| z * self.stretch)
    }

    /// The top of the highest layer that isn't clear, before stretching
    fn highest(&self) -> f32 {
        let solid = self.layers.iter().filter(|layer| !layer.clear);
        solid
            .map(|layer| layer.top)
            .fold(f32::MIN_POSITIVE, f32::max)
    }

    fn draw_tops(&self, rects: &WebGlBuffer, from: u32, to: u32) {
        if from == to {
            return;
        }
        let gl = &self.gl;
        gl.bind_buffer(Gl::ARRAY_BUFFER, Some(rects));
        gl.vertex_attrib_pointer_with_i32(0, 4, Gl::FLOAT, false, 0, from as i32 * RECT_BYTES);
        gl.draw_arrays_instanced(Gl::TRIANGLE_STRIP, 0, 4, (to - from) as i32);
    }

    /// What is in view of a batch, and how to draw it. `pixel` is the size of one at a distance of 1.
    fn runs(&self, batch: &Batch, pixel: f32, sight: &Sight) -> Vec<Run> {
        // Tiles that are next to each other in the buffer are drawn together. What is thinner than a
        // pixel adds up where it overlaps, so it doesn't hide anything on its layer.
        let Layer {
            bottom,
            top,
            round,
            visible,
            clear,
            base,
            ..
        } = self.layers[batch.layer];
        let mut runs: Vec<Run> = vec![];
        if !visible {
            return runs;
        }
        let heights = [bottom, top].map(|z| z * self.stretch);
        let swap = if batch.sheet.is_some() {
            self.painter.swap(whole(self.extent))
        } else {
            f32::INFINITY
        };
        let mut ground = Bounds::EMPTY;
        ground.add(&flip([0., 0., self.extent[0], self.extent[1]]));
        if pixel * sight.distance_to(&ground, heights) >= swap {
            return runs; // only the picture
        }
        for (tile, ends) in batch.starts.windows(2).enumerate() {
            let bounds = &batch.bounds[tile];
            if ends[0] == ends[1] || !sight.sees(bounds, heights) {
                continue;
            }
            let away = sight.distance_to(bounds, heights);
            let size = pixel * away;
            if size >= swap || batch.detail > 0. && batch.detail <= SEEN * size {
                continue;
            }
            // The farthest part of it can still be thin, or be fading in.
            let most = pixel * (away + bounds.across(heights));
            let whole = batch.detail == 0. || batch.detail > 2. * SEEN * most;
            let how = How {
                opaque: !clear && !base && whole && most < 0.65 * swap && batch.thinnest > most,
                solid: batch.thinnest > size && most < 0.65 * swap,
                round: round && batch.thinnest > ROUND * size,
            };
            match runs.last_mut() {
                Some((_, to, last)) if *to == ends[0] && *last == how => *to = ends[1],
                _ => runs.push((ends[0], ends[1], how)),
            }
        }
        runs
    }

    fn draw_run(
        &self,
        rects: &WebGlBuffer,
        colors: Option<&WebGlBuffer>,
        from: u32,
        to: u32,
        round: bool,
    ) {
        if from == to {
            return;
        }
        let (gl, first) = (&self.gl, from as i32);
        gl.bind_buffer(Gl::ARRAY_BUFFER, Some(rects));
        gl.vertex_attrib_pointer_with_i32(0, 4, Gl::FLOAT, false, 0, first * RECT_BYTES);
        if let Some(colors) = colors {
            gl.bind_buffer(Gl::ARRAY_BUFFER, Some(colors));
            gl.enable_vertex_attrib_array(1);
            // The fourth byte is skipped.
            let start = first * COLOR_BYTES;
            gl.vertex_attrib_pointer_with_i32(1, 3, Gl::UNSIGNED_BYTE, true, COLOR_BYTES, start);
        }
        let (corners, count) = (CORNERS.len() as i32, (to - from) as i32);
        gl.uniform1i(self.round.as_ref(), i32::from(round));
        if round {
            gl.draw_arrays_instanced(Gl::TRIANGLES, 0, ROUND_VERTICES, count);
        } else {
            gl.draw_elements_instanced_with_i32(
                Gl::TRIANGLES,
                corners,
                Gl::UNSIGNED_BYTE,
                0,
                count,
            );
        }
        if colors.is_some() {
            gl.disable_vertex_attrib_array(1);
        }
        let corners = if round { ROUND_VERTICES } else { corners };
        self.count(to - from, corners as u32 / 3 * (to - from));
    }

    /// Add one call to what this frame has.
    fn count(&self, boxes: u32, triangles: u32) {
        let mut drawn = self.drawn.get();
        drawn.boxes += boxes;
        drawn.triangles += triangles;
        drawn.calls += 1;
        self.drawn.set(drawn);
    }

    pub fn drawn(&self) -> Drawn {
        self.drawn.get()
    }

    /// The tiles that are close enough to see the inside of, or up to some times farther away, starting
    /// with the closest
    fn close(&self, camera: &Camera, sight: &Sight, times: f32) -> Vec<usize> {
        let limit = times * self.detail / (SEEN * camera.pixel());
        let heights = self.place_heights();
        let mut close: Vec<(f32, usize)> = (self.places.bounds.iter().enumerate())
            .filter(|(_, bounds)| !bounds.is_empty())
            .map(|(tile, bounds)| (sight.distance_to(bounds, heights), tile))
            .filter(|&(away, _)| away < limit)
            .collect();
        close.sort_by(|a, b| a.0.total_cmp(&b.0));
        close.into_iter().map(|(_, tile)| tile).collect()
    }

    /// Make the inside of some of these that don't have it yet, and return whether there are more.
    fn fill_in(&mut self, tiles: &[usize], most: usize) -> Result<bool, Error> {
        let mut built = 0;
        for &tile in tiles {
            if self.insides.contains_key(&tile) {
                continue;
            }
            if built == most {
                return Ok(true);
            }
            built += 1;
            let (rects, starts) = self.places.expand(&self.kinds, self.layers.len(), tile);
            let rects = upload(&self.gl, &rects)?;
            self.insides.insert(tile, Inside { rects, starts });
        }
        Ok(false)
    }

    /// Get some of what is near ready before it comes into view, without drawing it. This returns
    /// whether there is more.
    pub fn prepare(&mut self, camera: &Camera) -> Result<bool, Error> {
        self.fill_in(&self.close(camera, &camera.sight(), AHEAD), PREPARED)
    }
}
