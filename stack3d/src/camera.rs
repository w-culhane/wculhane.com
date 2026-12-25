//! A camera that orbits around a point, always from above. z points up, and y away from the viewer
//! at first.

use crate::geometry::Bounds;

type Vec3 = [f32; 3];
/// In columns, as WebGL has it
pub type Mat4 = [f32; 16];

const HALF_VIEW: f32 = 0.3; // half of the vertical field of view, in radians
const LOWEST: f32 = 0.; // pitch, straight from the side
const LEVEL: f32 = 0.08; // the pitch under which moving up and down does that instead of moving along the ground
const FLAT: f32 = 0.4; // the same, but for putting everything in view
const HIGHEST: f32 = std::f32::consts::FRAC_PI_2;
const LAMP: [f32; 2] = [0.5, 0.95]; // how far around it is and how high up, in radians
const TURN: f32 = 0.006; // radians per pixel
const FURTHEST: f32 = 2.; // times the distance where everything is in view
// How much of the view the scene takes up when it is all in view, with some room for its corners when
// it turns
const MARGIN: f32 = 0.86;

fn dot(a: Vec3, b: Vec3) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn ends(bounds: &Bounds, heights: [f32; 2]) -> [[f32; 2]; 3] {
    let [x, y] = std::array::from_fn(|i| [bounds.min[i], bounds.max[i]]);
    [x, y, heights]
}

#[derive(Clone, Debug)]
pub struct Camera {
    target: Vec3,
    yaw: f32,
    pitch: f32,
    /// The yaw and pitch that everything fits from. It stays at that distance when it turns, since
    /// its size in the view would keep changing otherwise.
    front: [f32; 2],
    distance: f32,
    furthest: f32,
    nearest: f32,
    /// The size of the scene in x, y (which goes from -y to 0), and z above the ground
    scene: Vec3,
    /// The lowest z, which is below the ground or 0
    bottom: f32,
    /// The lowest z of what is on the base, which is what is in view from straight on
    low: f32,
    /// The size of the view in pixels
    view: [f32; 2],
    /// Whether everything is in view because of fit(), and not where the user moved it to
    fitted: bool,
    /// Whether the user chose the height of the target, which zooming then goes toward
    raised: bool,
}

impl Camera {
    pub fn new(width: f32, height: f32, nearest: f32) -> Camera {
        Camera {
            target: [0.; 3],
            yaw: 0.,
            pitch: 1.,
            front: [0., 1.],
            distance: 1.,
            furthest: 1.,
            nearest,
            scene: [width, height, 0.],
            bottom: 0.,
            low: 0.,
            view: [1.; 2],
            fitted: true,
            raised: false,
        }
    }

    /// The directions to the right, up, and back toward the viewer
    fn axes(&self) -> [Vec3; 3] {
        let (sy, cy) = self.yaw.sin_cos();
        let (sp, cp) = self.pitch.sin_cos();
        [
            [cy, sy, 0.],
            [-sy * sp, cy * sp, cp],
            [sy * cp, -cy * cp, sp],
        ]
    }

    /// How much closer the camera is than when everything is in view
    pub fn level(&self) -> f32 {
        self.furthest / FURTHEST / self.distance
    }

    /// The minimum and maximum zoom levels reachable from the current scene and view size
    pub fn level_bounds(&self) -> [f32; 2] {
        let fit = self.furthest / FURTHEST;
        [fit / self.furthest.max(self.distance), fit / self.nearest]
    }

    /// The current camera pose as `[tx, ty, tz, yaw, pitch, distance]`
    pub fn view(&self) -> [f32; 6] {
        [
            self.target[0],
            self.target[1],
            self.target[2],
            self.yaw,
            self.pitch,
            self.distance,
        ]
    }

    /// Set the camera pose directly, for animated transitions.
    pub fn set_view(&mut self, target: Vec3, yaw: f32, pitch: f32, distance: f32) {
        self.target = target;
        self.yaw = yaw;
        self.pitch = pitch.clamp(LOWEST, HIGHEST);
        self.distance = distance.clamp(self.nearest, self.furthest.max(self.distance));
        self.fitted = false;
    }

    pub fn is_fitted(&self) -> bool {
        self.fitted
    }

    /// The fitted camera pose from a given angle, without moving this camera
    pub fn fit_view(&self, yaw: f32, pitch: f32) -> [f32; 6] {
        let mut next = self.clone();
        next.look_from(yaw, pitch);
        next.view()
    }

    /// The camera pose after a zoom step, without moving this camera
    pub fn zoom_view(&self, factor: f32, x: f32, y: f32) -> [f32; 6] {
        let mut next = self.clone();
        next.zoom(factor, x, y);
        next.view()
    }

    pub fn eye(&self) -> Vec3 {
        let back = self.axes()[2];
        std::array::from_fn(|i| self.target[i] + back[i] * self.distance)
    }

    /// The direction of a lamp behind the scene and to the left. It turns with the viewer, so that
    /// the tops of things always reflect the same amount of it.
    pub fn lamp(&self) -> Vec3 {
        let (s, c) = (self.yaw + LAMP[0]).sin_cos();
        let (up, along) = LAMP[1].sin_cos();
        [-s * along, c * along, up]
    }

    /// Where it looks, along the ground
    pub fn target(&self) -> [f32; 2] {
        [self.target[0], self.target[1]]
    }

    pub fn pitch(&self) -> f32 {
        self.pitch
    }

    pub fn distance(&self) -> f32 {
        self.distance
    }

    /// The size of a pixel at a distance of 1
    pub fn pixel(&self) -> f32 {
        2. * HALF_VIEW.tan() / self.view[1]
    }

    /// How far away to start drawing. This is as far as it can be without cutting off any of the scene, since thin
    /// layers would otherwise be too close together to tell which one is in front.
    fn near(&self) -> f32 {
        let (back, eye) = (self.axes()[2], self.eye());
        let [width, height, top] = self.scene;
        // Anything clear can go past the top.
        let sides = [[0., width], [-height, 0.], [self.bottom, 1.25 * top]];
        let least: f32 = (0..3)
            .map(|i| {
                let [low, high] = sides[i].map(|side| (eye[i] - side) * back[i]);
                low.min(high)
            })
            .sum();
        (0.9 * least).max(0.02 * self.distance)
    }

    pub fn matrix(&self) -> Mat4 {
        let [right, up, back] = self.axes();
        let eye = self.eye();
        let near = self.near();
        let far = self.distance + 2. * self.scene.iter().sum::<f32>();
        let focal = 1. / HALF_VIEW.tan();
        let aspect = self.view[0] / self.view[1];
        let (a, b) = ((far + near) / (near - far), 2. * far * near / (near - far));
        let row = |axis: Vec3, scale: f32| {
            [
                axis[0] * scale,
                axis[1] * scale,
                axis[2] * scale,
                -dot(axis, eye) * scale,
            ]
        };
        let (x, y, z) = (row(right, focal / aspect), row(up, focal), row(back, 1.));
        std::array::from_fn(|i| {
            let column = i / 4;
            match i % 4 {
                0 => x[column],
                1 => y[column],
                2 => a * z[column] + if column == 3 { b } else { 0. },
                _ => -z[column],
            }
        })
    }

    /// Where a point is in the view, from -1 to 1, unless it is behind the viewer
    fn project(&self, p: Vec3) -> Option<[f32; 2]> {
        let m = self.matrix();
        let at = |row: usize| m[row] * p[0] + m[row + 4] * p[1] + m[row + 8] * p[2] + m[row + 12];
        (at(3) > 0.).then(|| [at(0) / at(3), at(1) / at(3)])
    }

    /// The corners of the scene, without the base under it from straight on, which would mostly show that
    fn corners(&self) -> [Vec3; 8] {
        let [w, h, top] = self.scene;
        let bottom = if self.pitch < LEVEL {
            self.low
        } else {
            self.bottom
        };
        std::array::from_fn(|i| {
            [
                if i & 1 == 0 { 0. } else { w },
                if i & 2 == 0 { 0. } else { -h },
                if i & 4 == 0 { bottom } else { top },
            ]
        })
    }

    /// The lowest and highest x and y in the view of anything in the scene, if it is all in front
    fn extent(&self) -> Option<Bounds> {
        let mut extent = Bounds::EMPTY;
        for corner in self.corners() {
            let [x, y] = self.project(corner)?;
            extent.add(&[x, y, 0., 0.]);
        }
        Some(extent)
    }

    /// Put everything in view, without turning.
    pub fn fit(&mut self) {
        let [w, h, top] = self.scene;
        let now = [self.yaw, self.pitch];
        [self.yaw, self.pitch] = self.front;
        self.target = [w / 2., -h / 2., top / 2.];
        // What is closer looks larger, so the middle of the scene isn't in the middle of the view.
        // Moving there changes the distance that fits, and the other way around.
        for _ in 0..4 {
            let (mut low, mut high) = (0., 20. * (w + h + top));
            for _ in 0..30 {
                self.distance = (low + high) / 2.;
                let fits = self
                    .extent()
                    .is_some_and(|e| (0..2).all(|i| e.max[i] - e.min[i] < 2. * MARGIN));
                if fits {
                    high = self.distance;
                } else {
                    low = self.distance;
                }
            }
            self.distance = high;
            if let Some(e) = self.extent() {
                let [x, y] = std::array::from_fn(|i| (e.min[i] + e.max[i]) / 4. * self.view[i]);
                self.slide(-x, y, FLAT);
            }
        }
        self.furthest = FURTHEST * self.distance;
        self.turn(now[0] - self.yaw);
        self.pitch = now[1];
        self.fitted = true;
        self.raised = false;
    }

    /// Turn around the middle of the scene, which stays in the same place in the view.
    fn turn(&mut self, angle: f32) {
        let middle = [self.scene[0] / 2., -self.scene[1] / 2.];
        let [x, y] = std::array::from_fn(|i| self.target[i] - middle[i]);
        let (s, c) = angle.sin_cos();
        self.target[0] = middle[0] + c * x - s * y;
        self.target[1] = middle[1] + s * x + c * y;
        self.yaw += angle;
    }

    pub fn look_from(&mut self, yaw: f32, pitch: f32) {
        self.yaw = yaw;
        self.pitch = pitch.clamp(LOWEST, HIGHEST);
        self.front = [self.yaw, self.pitch];
        self.fit();
    }

    pub fn resize(&mut self, width: f32, height: f32) {
        self.view = [width.max(1.), height.max(1.)];
        self.refit();
    }

    /// Set the lowest z of what is on the base, before `set_ends`.
    pub fn set_low(&mut self, low: f32) {
        self.low = low;
    }

    /// Change how far the scene goes below and above the ground, staying at the same place in it.
    pub fn set_ends(&mut self, bottom: f32, top: f32) {
        self.bottom = bottom.min(0.);
        if self.scene[2] > 0. {
            self.target[2] *= top / self.scene[2];
        }
        self.scene[2] = top;
        self.refit();
    }

    /// Update how far away fits everything. This only moves the camera if everything was in view.
    fn refit(&mut self) {
        let mut whole = self.clone();
        whole.fit();
        if self.fitted {
            *self = whole;
        } else {
            self.furthest = whole.furthest;
        }
    }

    /// Turn by a distance in pixels, around the middle of the scene if everything was in view.
    pub fn orbit(&mut self, dx: f32, dy: f32) {
        if self.fitted {
            self.turn(-dx * TURN);
        } else {
            self.yaw -= dx * TURN;
        }
        self.pitch = (self.pitch + dy * TURN).clamp(LOWEST, HIGHEST);
    }

    /// Move the focus height up or down by a vertical drag distance in pixels.
    pub fn elevate(&mut self, dy: f32) {
        let size = self.pixel() * self.distance;
        let before = self.target;
        self.target[2] += dy * size / self.pitch.cos().max(0.25);
        self.raised = true;
        self.limit(before);
    }

    /// Move the scene by a distance in pixels, along the ground unless it is seen from below `level`,
    /// where up and down in the view are almost that in the scene.
    fn slide(&mut self, dx: f32, dy: f32, level: f32) {
        let size = self.pixel() * self.distance;
        let (sy, cy) = self.yaw.sin_cos();
        let across = -dx * size;
        self.target[0] += cy * across;
        self.target[1] += sy * across;
        if self.pitch < level {
            self.target[2] += dy * size / self.pitch.cos();
        } else {
            // Moving along the ground covers less of the view than its length, from a low angle.
            let away = dy * size / self.pitch.sin();
            self.target[0] -= sy * away;
            self.target[1] += cy * away;
        }
    }

    /// Move the scene by a distance in pixels.
    pub fn pan(&mut self, dx: f32, dy: f32) {
        let before = self.target;
        self.slide(dx, dy, LEVEL);
        self.raised |= self.pitch < LEVEL;
        self.limit(before);
    }

    /// Move the scene so that what was at `(x - dx, y - dy)` on the target plane follows to `(x, y)`.
    /// Falls back to screen-center panning near the horizon.
    pub fn pan_at(&mut self, x: f32, y: f32, dx: f32, dy: f32) {
        let start = self.target;
        let at = |x, y| {
            self.plane_at(x, y, start[2])
                .filter(|_| self.pitch >= LEVEL)
        };
        if let (Some(before), Some(after)) = (at(x - dx, y - dy), at(x, y)) {
            self.target[0] += before[0] - after[0];
            self.target[1] += before[1] - after[1];
            self.limit(start);
        } else {
            self.pan(dx, dy);
        }
    }

    /// Zoom by a factor, keeping what is on the ground at a place in the view (in pixels) there, or
    /// what is at the height of the target after `elevate`. From the side, it is what is as far away as
    /// the target. The camera goes toward that, and through any layers above it.
    pub fn zoom(&mut self, factor: f32, x: f32, y: f32) {
        // It can already be past the furthest if the view or scene changed.
        let furthest = self.furthest.max(self.distance);
        let distance = (self.distance / factor).clamp(self.nearest, furthest);
        let before = self.target;
        let part = 1. - distance / self.distance;
        let height = if self.raised { self.target[2] } else { 0. };
        let point = if self.pitch < LEVEL {
            self.raised = true;
            self.facing_at(x, y)
        } else {
            self.plane_at(x, y, height).unwrap_or(self.target)
        };
        self.target = std::array::from_fn(|i| self.target[i] + (point[i] - self.target[i]) * part);
        // When zooming back out toward full view, gently recenter so orbiting stays balanced.
        if distance > self.distance {
            let fit = self.furthest / FURTHEST;
            let pull = ((distance - fit * 0.7) / (fit * 0.3)).clamp(0., 1.);
            if pull > 0. {
                let center = [self.scene[0] / 2., -self.scene[1] / 2., self.scene[2] / 2.];
                let step = (1. - self.distance / distance) * pull;
                self.target =
                    std::array::from_fn(|i| self.target[i] + (center[i] - self.target[i]) * step);
            }
        }
        self.distance = distance;
        self.limit(before);
    }

    /// Keep the target in the scene. Turning can put it a little outside, and then it only can't go
    /// farther than it was before, so that it doesn't jump back in.
    fn limit(&mut self, before: Vec3) {
        let [w, h, top] = self.scene;
        for (i, [low, high]) in [[0., w], [-h, 0.], [0., top]].into_iter().enumerate() {
            self.target[i] = self.target[i].clamp(before[i].min(low), before[i].max(high));
        }
        self.fitted = false;
    }

    /// What is at a place on the view (in pixels) on the plane through the target that faces the viewer
    fn facing_at(&self, x: f32, y: f32) -> Vec3 {
        let [right, up, _] = self.axes();
        let size = self.pixel() * self.distance;
        let (a, b) = (
            (x - self.view[0] / 2.) * size,
            (self.view[1] / 2. - y) * size,
        );
        std::array::from_fn(|i| self.target[i] + right[i] * a + up[i] * b)
    }

    /// Where a ray through a place on the view (in pixels) hits the horizontal plane at `z`,
    /// or `None` if the ray points above or too close to the horizon.
    fn plane_at(&self, x: f32, y: f32, z: f32) -> Option<Vec3> {
        let [right, up, back] = self.axes();
        let size = self.pixel();
        let (a, b) = (
            (x - self.view[0] / 2.) * size,
            (self.view[1] / 2. - y) * size,
        );
        let ray: Vec3 = std::array::from_fn(|i| right[i] * a + up[i] * b - back[i]);
        if ray[2] >= -1e-4 {
            return None;
        }
        let eye = self.eye();
        let long = (z - eye[2]) / ray[2];
        (long > 0. && long <= 10. * self.distance)
            .then(|| [eye[0] + ray[0] * long, eye[1] + ray[1] * long, z])
    }

    /// What to find out which parts of the scene are in view and how far away they are with
    pub fn sight(&self) -> Sight {
        let matrix = self.matrix();
        let row = |i: usize| -> [f32; 4] { std::array::from_fn(|column| matrix[4 * column + i]) };
        let w = row(3);
        let plane = |i: usize| {
            let (axis, sign) = (row(i / 2), if i.is_multiple_of(2) { 1. } else { -1. });
            std::array::from_fn(|column| w[column] + sign * axis[column])
        };
        Sight {
            matrix,
            eye: self.eye(),
            planes: std::array::from_fn(plane),
        }
    }
}

/// Where a camera is for a frame, to check many things against
pub struct Sight {
    pub matrix: Mat4,
    pub eye: Vec3,
    /// The sides of the view. A point is inside of one if its product with it is above 0.
    planes: [[f32; 4]; 6],
}

impl Sight {
    /// Whether anything in some bounds could be in view, between the lowest and highest z of it
    pub fn sees(&self, bounds: &Bounds, heights: [f32; 2]) -> bool {
        if bounds.is_empty() {
            return false;
        }
        let ends = ends(bounds, heights);
        self.planes.iter().all(|plane| {
            // The corner that is the farthest inside
            let most = (0..3).map(|i| (plane[i] * ends[i][0]).max(plane[i] * ends[i][1]));
            most.sum::<f32>() + plane[3] >= 0.
        })
    }

    /// The distance to the closest point of some bounds that aren't empty, in view or not
    pub fn distance_to(&self, bounds: &Bounds, heights: [f32; 2]) -> f32 {
        let (eye, ends) = (self.eye, ends(bounds, heights));
        let away: Vec3 = std::array::from_fn(|i| eye[i] - eye[i].clamp(ends[i][0], ends[i][1]));
        dot(away, away).sqrt()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn camera() -> Camera {
        let mut camera = Camera::new(260., 250., 1.);
        camera.resize(800., 500.);
        camera.set_ends(0., 40.);
        camera.look_from(0.5, 0.8);
        camera
    }

    fn pixels(camera: &Camera, p: Vec3) -> [f32; 2] {
        let [x, y] = camera.project(p).unwrap();
        [(x + 1.) * 400., (1. - y) * 250.]
    }

    #[test]
    fn fitting_has_every_corner_in_view_without_much_room() {
        let extent = camera().extent().unwrap();
        let most = extent
            .max
            .iter()
            .chain(&extent.min)
            .fold(0f32, |a, b| a.max(b.abs()));
        assert!((most - MARGIN).abs() < 0.02, "{extent:?}");
        for i in 0..2 {
            assert!((extent.min[i] + extent.max[i]).abs() < 0.02, "{extent:?}");
        }
    }

    #[test]
    fn every_shape_fits_from_every_view() {
        for (width, height, bottom, top) in [(264., 264., -3., 36.), (4.8, 2., -0.4, 0.55)] {
            let mut camera = Camera::new(width, height, 0.1);
            camera.resize(840., 450.);
            camera.set_ends(bottom, top);
            for (yaw, pitch) in [(-0.5, 0.75), (0., HIGHEST), (0., 0.), (-0.5, 0.14)] {
                camera.look_from(yaw, pitch);
                let extent = camera.extent().unwrap();
                for i in 0..2 {
                    assert!(extent.max[i] < 0.9 && extent.min[i] > -0.9, "{extent:?}");
                }
            }
        }
    }

    #[test]
    fn the_view_from_straight_on_ignores_the_base() {
        let mut camera = camera();
        camera.set_low(-2.);
        camera.set_ends(-100., 40.);
        camera.look_from(0., 0.);
        let [low, high] = [-2., 40.].map(|z| camera.project([130., 0., z]).unwrap()[1]);
        assert!((low + high).abs() < 0.05, "{low} {high}");
    }

    #[test]
    fn fitting_has_what_is_below_the_ground_in_view() {
        let mut camera = camera();
        camera.set_ends(-20., 240.);
        camera.look_from(-0.5, LEVEL);
        for [x, y] in [[0., 0.], [260., 0.], [0., -250.], [260., -250.]] {
            let place = camera.project([x, y, -20.]).unwrap();
            assert!(place.iter().all(|n| n.abs() < 0.96), "{place:?}");
        }
    }

    #[test]
    fn turning_keeps_everything_in_view_at_the_same_distance() {
        for (width, height) in [(1200., 750.), (350., 550.)] {
            let mut camera = Camera::new(264., 264., 5.);
            camera.set_ends(-3., 36.);
            camera.resize(width, height);
            camera.look_from(-0.5, 0.75);
            let distance = camera.distance;
            for _ in 0..110 {
                camera.orbit(10., 0.);
                assert_eq!(camera.distance, distance);
                let extent = camera.extent().unwrap();
                assert!(
                    extent.max.iter().chain(&extent.min).all(|n| n.abs() < 1.),
                    "{extent:?}"
                );
            }
        }
    }

    #[test]
    fn fitting_again_after_turning_changes_nothing() {
        let mut camera = camera();
        camera.orbit(300., 40.);
        let before = camera.clone();
        camera.resize(800., 500.);
        assert_eq!([camera.yaw, camera.pitch], [before.yaw, before.pitch]);
        assert!((camera.distance - before.distance).abs() < 0.01);
        for i in 0..3 {
            assert!((camera.target[i] - before.target[i]).abs() < 0.01);
        }
    }

    #[test]
    fn everything_fits_from_any_angle_when_zoomed_out() {
        let mut camera = camera();
        for _ in 0..20 {
            camera.zoom(0.8, 400., 250.);
        }
        camera.pitch = HIGHEST;
        for _ in 0..110 {
            camera.orbit(10., 0.);
            let extent = camera.extent().unwrap();
            assert!(extent.max.iter().chain(&extent.min).all(|n| n.abs() < 1.));
        }
    }

    #[test]
    fn zooming_out_has_everything_in_view_after_the_shape_changes() {
        for change in [(|c| c.resize(390., 700.)) as fn(&mut Camera), |c| {
            c.set_ends(0., 400.)
        }] {
            let mut camera = camera();
            camera.zoom(1.1, 400., 250.);
            let distance = camera.distance;
            change(&mut camera);
            assert_eq!(camera.distance, distance);
            for _ in 0..50 {
                camera.zoom(0.8, camera.view[0] / 2., camera.view[1] / 2.);
            }
            let extent = camera.extent().unwrap();
            for i in 0..2 {
                assert!(extent.max[i] - extent.min[i] < 2., "{extent:?}");
            }
            assert!((camera.level() - 1. / FURTHEST).abs() < 0.01);
        }
    }

    #[test]
    fn zooming_never_jumps_closer_after_the_view_gets_wider() {
        let mut camera = camera();
        camera.resize(390., 700.);
        camera.zoom(0.7, 195., 350.);
        let distance = camera.distance;
        camera.resize(800., 500.);
        camera.zoom(0.9, 400., 250.);
        assert_eq!(camera.distance, distance);
    }

    #[test]
    fn zooming_keeps_the_point_under_the_pointer() {
        let mut camera = camera();
        let point = camera.plane_at(450., 300., 0.).unwrap();
        for _ in 0..10 {
            camera.zoom(1.3, 450., 300.);
        }
        let [x, y] = pixels(&camera, point);
        assert!((x - 450.).abs() < 0.5 && (y - 300.).abs() < 0.5, "{x} {y}");
    }

    #[test]
    fn panning_follows_the_pointer_near_the_middle() {
        let mut camera = camera();
        camera.zoom(4., 400., 250.);
        camera.target[2] = 0.;
        let point = camera.plane_at(400., 250., 0.).unwrap();
        camera.pan(6., 4.);
        let [x, y] = pixels(&camera, point);
        assert!((x - 406.).abs() < 0.3 && (y - 254.).abs() < 0.3, "{x} {y}");
    }

    #[test]
    fn panning_at_pointer_tracks_off_center_at_low_pitch() {
        let mut camera = camera();
        camera.look_from(0.3, 0.25);
        camera.zoom(3., 400., 250.);
        let z = camera.target[2];
        let point = camera.plane_at(620., 380., z).unwrap();
        camera.pan_at(580., 360., -40., -20.);
        let [x, y] = pixels(&camera, point);
        assert!((x - 580.).abs() < 0.5 && (y - 360.).abs() < 0.5, "{x} {y}");
    }

    #[test]
    fn low_pitch_raycast_handles_horizon_safely() {
        let mut camera = camera();
        camera.look_from(0.2, LOWEST);
        assert!(camera.plane_at(400., 0., 0.).is_none());
        let before = camera.view();
        camera.zoom(1.5, 400., 0.);
        assert!(camera.view().iter().all(|v| v.is_finite()));
        assert!(camera.distance < before[5]);
        camera.pan_at(400., 0., 20., 10.);
        assert!(camera.view().iter().all(|v| v.is_finite()));
    }

    #[test]
    fn zooming_out_recenters_toward_the_middle() {
        let mut camera = camera();
        camera.zoom(6., 100., 100.);
        let off_center = (camera.target[0] - 130.).hypot(camera.target[1] + 125.);
        assert!(off_center > 30., "{off_center}");
        for _ in 0..20 {
            camera.zoom(0.8, 400., 250.);
        }
        let after = (camera.target[0] - 130.).hypot(camera.target[1] + 125.);
        assert!(after < off_center * 0.5, "{after} vs {off_center}");
    }

    #[test]
    fn elevating_adjusts_focus_height_within_the_stack() {
        let mut camera = camera();
        camera.set_ends(0., 200.);
        camera.look_from(0., 0.2);
        camera.zoom(4., 400., 250.);
        let start = camera.target[2];
        camera.elevate(40.);
        assert!(camera.target[2] > start);
        for _ in 0..50 {
            camera.elevate(100.);
        }
        assert_eq!(camera.target[2], 200.);
        for _ in 0..100 {
            camera.elevate(-100.);
        }
        assert_eq!(camera.target[2], 0.);
    }

    #[test]
    fn zooming_in_stays_at_the_height_it_was_moved_to() {
        let mut camera = camera();
        camera.elevate(1000.);
        assert_eq!(camera.target[2], 40.);
        let point = camera.plane_at(450., 300., 40.).unwrap();
        for _ in 0..10 {
            camera.zoom(1.25, 450., 300.);
        }
        assert!((camera.target[2] - 40.).abs() < 0.01);
        let [x, y] = pixels(&camera, point);
        assert!((x - 450.).abs() < 0.5 && (y - 300.).abs() < 0.5, "{x} {y}");
        camera.look_from(0.5, 0.8);
        for _ in 0..10 {
            camera.zoom(1.25, 400., 250.);
        }
        assert!(camera.target[2] < 5.);
    }

    #[test]
    fn a_target_outside_of_the_scene_never_jumps_back_in() {
        let mut camera = camera();
        camera.target = [-20., 30., 10.];
        let view = camera.view();
        camera.set_view(camera.target, view[3], view[4], view[5]);
        assert_eq!(camera.view(), view);
        camera.zoom(1.001, 400., 250.);
        camera.pan(0.01, 0.01);
        assert!((camera.target[0] + 20.).hypot(camera.target[1] - 30.) < 1.);
        // It can still only go back.
        camera.pan(1000., 0.);
        assert!(camera.target[0] > -21., "{:?}", camera.target);
    }

    #[test]
    fn panning_from_the_side_goes_up_and_down() {
        let mut camera = camera();
        camera.look_from(0., 0.);
        camera.zoom(4., 400., 250.);
        let point = camera.target;
        camera.pan_at(420., 260., 20., 10.);
        let [x, y] = pixels(&camera, point);
        assert!((x - 420.).abs() < 0.5 && (y - 260.).abs() < 0.5, "{x} {y}");
    }

    #[test]
    fn zooming_from_the_side_goes_toward_the_pointer() {
        for (x, y) in [(300., 245.), (450., 252.)] {
            let mut camera = camera();
            camera.look_from(0., 0.);
            let away = camera.target[1];
            for _ in 0..3 {
                let point = camera.facing_at(x, y);
                camera.zoom(1.25, x, y);
                let [a, b] = pixels(&camera, point);
                assert!((a - x).abs() < 0.5 && (b - y).abs() < 0.5, "{a} {b}");
                assert!((camera.target[1] - away).abs() < 1e-3);
            }
        }
    }

    #[test]
    fn right_is_right_and_farther_rows_are_higher() {
        let mut camera = camera();
        camera.look_from(0., 0.8);
        let middle = pixels(&camera, [130., -125., 0.]);
        assert!(pixels(&camera, [140., -125., 0.])[0] > middle[0]);
        assert!(pixels(&camera, [130., -115., 0.])[1] < middle[1]);
        assert!(pixels(&camera, [130., -125., 10.])[1] < middle[1]);
    }

    #[test]
    fn only_tiles_in_view_are_seen() {
        const HEIGHTS: [f32; 2] = [0., 40.];
        let mut camera = camera();
        let tile = |x: f32, y: f32| Bounds {
            min: [x, y],
            max: [x + 10., y + 10.],
        };
        let near = tile(125., -130.);
        assert!(camera.sight().sees(&tile(0., -250.), HEIGHTS));
        camera.look_from(0., 1.5);
        camera.zoom(20., 400., 250.);
        let sight = camera.sight();
        assert!(sight.sees(&near, HEIGHTS));
        assert!(!sight.sees(&tile(0., -250.), HEIGHTS));
        assert!(!sight.sees(&Bounds::EMPTY, HEIGHTS));
        assert!(sight.distance_to(&near, HEIGHTS) < sight.distance_to(&tile(0., -250.), HEIGHTS));
    }

    #[test]
    fn nothing_is_cut_off_in_front() {
        let mut camera = camera();
        assert!(camera.near() > 0.1 * camera.distance);
        for (yaw, pitch, zoom) in [(0.5, 0.8, 1.), (2., 0.1, 1.), (0., 1.5, 3.), (4., 0.4, 20.)] {
            camera.look_from(yaw, pitch);
            camera.zoom(zoom, 400., 250.);
            let (back, eye) = (camera.axes()[2], camera.eye());
            for corner in 0..8 {
                let at = |i: usize, side: [f32; 2]| side[corner >> i & 1];
                let p = [at(0, [0., 260.]), at(1, [-250., 0.]), at(2, [0., 48.])];
                let away = dot(back, std::array::from_fn(|i| eye[i] - p[i]));
                assert!(away >= camera.near() || camera.near() == 0.02 * camera.distance);
            }
        }
    }
}
