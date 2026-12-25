//! Draws layouts made of flat layers in 3D, such as chips.
//!
//! A scene has layers, which each have a bottom, a top, and a color, and boxes on them. It can also
//! have kinds, which are sets of shapes that are repeated in many places, such as standard cells.
//! The inside of those is only drawn from close up. Sizes can be in any unit, x points right and y
//! points down as in most layouts, and heights go up from 0.
//!
//! The page decides when to draw and handles all of the input, so this only has a camera to move.

mod camera;
mod geometry;
mod relief;
mod renderer;
mod scene;
mod sheet;

use wasm_bindgen::prelude::*;
use web_sys::{HtmlCanvasElement, WebGl2RenderingContext, WebGlContextAttributes};

use camera::Camera;
use renderer::Renderer;
use scene::{Kind, Layer, Place};

const TILES: f32 = 28.; // along the longer side

#[wasm_bindgen]
pub struct Viewer {
    canvas: HtmlCanvasElement,
    camera: Camera,
    renderer: Renderer,
}

fn check(is_right: bool, problem: &str) -> Result<(), JsError> {
    if is_right {
        Ok(())
    } else {
        Err(JsError::new(problem))
    }
}

fn error(problem: String) -> JsError {
    JsError::new(&problem)
}

fn rgb(color: u32) -> [f32; 3] {
    let [_, r, g, b] = color.to_be_bytes().map(|byte| f32::from(byte) / 255.);
    [r, g, b]
}

#[wasm_bindgen]
impl Viewer {
    /// The camera can get as close as `nearest` to the ground. `antialias` is for smooth edges, which takes a
    /// lot longer to draw. `sheet` is how many pixels the pictures of crowded layers have along each side.
    #[wasm_bindgen(constructor)]
    pub fn new(
        canvas: HtmlCanvasElement,
        width: f32,
        height: f32,
        nearest: f32,
        antialias: bool,
        sheet: i32,
    ) -> Result<Viewer, JsError> {
        check(
            width > 0. && height > 0. && nearest > 0.,
            "sizes have to be above 0",
        )?;
        check(sheet > 0, "sizes have to be above 0")?;
        let options = WebGlContextAttributes::new();
        options.set_alpha(false);
        options.set_antialias(antialias);
        let gl = canvas
            .get_context_with_context_options("webgl2", &options)
            .ok()
            .flatten()
            .and_then(|context| context.dyn_into::<WebGl2RenderingContext>().ok())
            .ok_or_else(|| JsError::new("WebGL2 is not available"))?;
        let tile = width.max(height) / TILES;
        Ok(Viewer {
            canvas,
            camera: Camera::new(width, height, nearest),
            renderer: Renderer::new(gl, [width, height], tile, sheet).map_err(error)?,
        })
    }

    /// Add a layer, with its color as 0xRRGGBB, and return its number. All of the layers have to be
    /// added before anything on them. They are drawn from the lowest bottom to the highest, so one
    /// shouldn't go past the bottom of another that starts above it.
    pub fn add_layer(&mut self, bottom: f32, top: f32, color: u32) -> usize {
        self.renderer.layers.push(Layer {
            bottom,
            top,
            color: rgb(color),
            paint: None,
            shine: 0.,
            visible: true,
            clear: false,
            base: false,
            round: false,
            cover: 0.,
        });
        self.measure();
        self.renderer.layers.len() - 1
    }

    /// Add boxes as x, y, width, height, x, ... to a layer. `colors` has one for each box as
    /// 0xBBGGRR, or is empty to use the layer's. The boxes are left out from far away, where
    /// `detail` is less than about a pixel long, or never if it is 0.
    pub fn add_boxes(
        &mut self,
        layer: usize,
        boxes: &[f32],
        colors: &[u32],
        detail: f32,
    ) -> Result<(), JsError> {
        check(layer < self.renderer.layers.len(), "there is no such layer")?;
        check(boxes.len().is_multiple_of(4), "a box has four numbers")?;
        check(
            colors.is_empty() || colors.len() == boxes.len() / 4,
            "there has to be a color for each box",
        )?;
        self.renderer
            .add_boxes(layer, boxes, colors, detail)
            .map_err(error)
    }

    /// Add an empty kind, and return its number.
    pub fn add_kind(&mut self, width: f32, height: f32) -> usize {
        self.renderer.kinds.push(Kind {
            width,
            height,
            shapes: vec![],
        });
        self.renderer.kinds.len() - 1
    }

    /// Add a polygon as x, y, x, y, ... to a kind. All of its edges have to be horizontal or vertical.
    pub fn add_polygon(
        &mut self,
        kind: usize,
        layer: usize,
        points: &[f32],
    ) -> Result<(), JsError> {
        check(layer < self.renderer.layers.len(), "there is no such layer")?;
        check(points.len().is_multiple_of(2), "a point has two numbers")?;
        let kind = self.renderer.kinds.get_mut(kind);
        kind.ok_or_else(|| JsError::new("there is no such kind"))?
            .add(layer, points);
        Ok(())
    }

    /// Set where every kind goes, by its top left corner. Bit 0 of `turns` flips y, and bit 1 flips
    /// x. `detail` is as in add_boxes.
    pub fn place_kinds(
        &mut self,
        kinds: &[u16],
        x: &[f32],
        y: &[f32],
        turns: &[u8],
        detail: f32,
    ) -> Result<(), JsError> {
        let count = kinds.len();
        check(
            x.len() == count && y.len() == count && turns.len() == count,
            "the lists have to be the same length",
        )?;
        let known = self.renderer.kinds.len();
        check(
            kinds.iter().all(|&k| usize::from(k) < known),
            "there is no such kind",
        )?;
        let places: Vec<Place> = (0..count)
            .map(|i| Place {
                kind: kinds[i],
                turn: turns[i],
                x: x[i],
                y: y[i],
            })
            .collect();
        self.renderer.set_places(&places, detail);
        Ok(())
    }

    /// Draw a layer and everything on it in one color, as 0xRRGGBB, or in the original colors if
    /// there isn't one. With `shine`, the color is instead what it reflects of the lights around it,
    /// which look smaller and sharper the higher that is. About 12 looks like brushed metal.
    pub fn paint_layer(&mut self, layer: usize, color: Option<u32>, shine: Option<f32>) {
        if let Some(layer) = self.renderer.layers.get_mut(layer) {
            layer.paint = color.map(rgb);
            layer.shine = color.and(shine).unwrap_or(0.);
        }
    }

    /// Whether the layers with a shine reflect the long lights, which move over them when the view turns
    pub fn set_reflections(&mut self, are_on: bool) {
        self.renderer.reflects = are_on;
    }

    /// Make a layer something clear around everything else, such as glass. Only its tint, edges, and
    /// reflections show if it is painted with a shine, and those fade as the viewer gets close to it.
    /// It can go past others.
    pub fn clear_layer(&mut self, layer: usize) {
        if let Some(layer) = self.renderer.layers.get_mut(layer) {
            layer.clear = true;
        }
    }

    /// Draw cylinders in the boxes of a layer, where they are large enough in the view to tell.
    pub fn round_layer(&mut self, layer: usize) {
        if let Some(layer) = self.renderer.layers.get_mut(layer) {
            layer.round = true;
        }
    }

    /// Make a layer part of the base under everything, which doesn't have to be in view from straight on.
    pub fn base_layer(&mut self, layer: usize) {
        if let Some(layer) = self.renderer.layers.get_mut(layer) {
            layer.base = true;
            self.measure();
        }
    }

    pub fn show_layer(&mut self, layer: usize, visible: bool) {
        if let Some(layer) = self.renderer.layers.get_mut(layer) {
            layer.visible = visible;
            self.measure();
        }
    }

    /// Multiply every height by this.
    pub fn set_stretch(&mut self, stretch: f32) {
        self.renderer.stretch = stretch;
        self.measure();
    }

    /// Set the size of the canvas in pixels of the page, with the pixels of the screen in each.
    pub fn resize(&mut self, width: f32, height: f32, density: f32) {
        self.canvas
            .set_width((width * density).round().max(1.) as u32);
        self.canvas
            .set_height((height * density).round().max(1.) as u32);
        self.camera.resize(width, height);
    }

    /// Put everything in view, looking from an angle in radians. A pitch of about 1.57 is straight down.
    pub fn look_from(&mut self, yaw: f32, pitch: f32) {
        self.camera.look_from(yaw, pitch);
    }

    /// Look from the same place as another viewer, such as one that lost its WebGL context. Set the
    /// stretch and size after this if they could be different.
    pub fn look_like(&mut self, other: &Viewer) {
        self.camera = other.camera.clone();
    }

    pub fn orbit(&mut self, dx: f32, dy: f32) {
        self.camera.orbit(dx, dy);
    }

    pub fn pan(&mut self, dx: f32, dy: f32) {
        self.camera.pan(dx, dy);
    }

    /// Pan so that what was under the pointer at `(x - dx, y - dy)` follows to `(x, y)`.
    pub fn pan_at(&mut self, x: f32, y: f32, dx: f32, dy: f32) {
        self.camera.pan_at(x, y, dx, dy);
    }

    /// Move the vertical focus height by a drag distance in pixels.
    pub fn elevate(&mut self, dy: f32) {
        self.camera.elevate(dy);
    }

    /// Zoom in toward a place on the canvas.
    pub fn zoom(&mut self, factor: f32, x: f32, y: f32) {
        self.camera.zoom(factor, x, y);
    }

    /// The current camera pose as `[tx, ty, tz, yaw, pitch, distance]`.
    pub fn view(&self) -> Vec<f32> {
        self.camera.view().to_vec()
    }

    /// Set the camera pose directly, for animated transitions.
    pub fn set_view(&mut self, tx: f32, ty: f32, tz: f32, yaw: f32, pitch: f32, distance: f32) {
        self.camera.set_view([tx, ty, tz], yaw, pitch, distance);
    }

    /// Whether everything is in view because it was fitted, and not where the user moved it to
    pub fn is_fitted(&self) -> bool {
        self.camera.is_fitted()
    }

    /// The fitted camera pose from a given angle, without moving the camera.
    pub fn fit_view(&self, yaw: f32, pitch: f32) -> Vec<f32> {
        self.camera.fit_view(yaw, pitch).to_vec()
    }

    /// The camera pose after a zoom step, without moving the camera.
    pub fn zoom_view(&self, factor: f32, x: f32, y: f32) -> Vec<f32> {
        self.camera.zoom_view(factor, x, y).to_vec()
    }

    /// The minimum and maximum zoom levels reachable right now.
    pub fn level_bounds(&self) -> Vec<f32> {
        self.camera.level_bounds().to_vec()
    }

    /// Where the viewer is, in the same coordinates as `matrix` takes
    pub fn eye(&self) -> Vec<f32> {
        self.camera.eye().to_vec()
    }

    /// What turns a place in the scene into one in the view, in columns. y points up, so it is from
    /// 0 to the negative of the height, and z is after stretching.
    pub fn matrix(&self) -> Vec<f32> {
        self.camera.matrix().to_vec()
    }

    /// How far it is zoomed in, where 1 has everything in view
    pub fn level(&self) -> f32 {
        self.camera.level()
    }

    /// How many boxes, triangles, draw calls, and layers drawn as pictures the last frame had
    pub fn stats(&self) -> Vec<u32> {
        let drawn = self.renderer.drawn();
        vec![drawn.boxes, drawn.triangles, drawn.calls, drawn.sheets]
    }

    /// Get some of the detail that is near ready ahead of time, and return whether there is more. This
    /// is for between frames.
    pub fn prepare(&mut self) -> Result<bool, JsError> {
        self.renderer.prepare(&self.camera).map_err(error)
    }

    /// Draw a frame, and return whether it needs another one to fill in more detail.
    pub fn draw(&mut self) -> Result<bool, JsError> {
        let (width, height) = (self.canvas.width() as i32, self.canvas.height() as i32);
        self.renderer
            .draw(&self.camera, width, height)
            .map_err(error)
    }
}

impl Viewer {
    /// Tell the camera how tall everything is.
    fn measure(&mut self) {
        let [bottom, top] = self.renderer.ends();
        self.camera.set_low(self.renderer.low());
        self.camera.set_ends(bottom, top);
    }
}
