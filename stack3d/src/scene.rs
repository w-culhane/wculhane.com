//! What there is to draw, without anything that needs a browser.

use crate::geometry::{Bounds, Grid, Rect, cut, sort};

/// A layer has the same height everywhere.
#[derive(Clone, Copy, Debug)]
pub struct Layer {
    pub bottom: f32,
    pub top: f32,
    pub color: [f32; 3],
    /// Instead of the color, and the colors of any boxes
    pub paint: Option<[f32; 3]>,
    /// How sharp the lights that it reflects are, or 0 for flat colors
    pub shine: f32,
    pub visible: bool,
    /// Whether it is something clear around everything else, which is drawn last
    pub clear: bool,
    /// Whether it is only what everything else is on
    pub base: bool,
    /// Whether its boxes are the outsides of cylinders
    pub round: bool,
    /// About how much of the scene the boxes on it cover, from 0 to 1
    pub cover: f32,
}

const SHADE: f32 = 1.5; // how many times its own area a box shades, below and around it
pub const FLOOR: f32 = 0.5; // the cover of a layer that hides what is under it, instead of shading it

/// How much light gets down to a height, past the layers in view that are above it. This has no
/// steps, so that boxes on top of each other look like one. Layers with the same bottom are mostly
/// parts of the same things, so only the one that shades the most counts.
pub fn light(layers: &[Layer], z: f32) -> f32 {
    let mut covers: Vec<(f32, f32)> = (layers.iter())
        .filter(|layer| layer.visible && layer.cover < FLOOR && layer.top > z)
        .map(|layer| {
            let part = ((layer.top - z) / (layer.top - layer.bottom)).min(1.);
            (layer.bottom, layer.cover * part)
        })
        .collect();
    covers.sort_by(|a, b| a.0.total_cmp(&b.0).then(b.1.total_cmp(&a.1)));
    covers.dedup_by_key(|cover| cover.0);
    (-SHADE * covers.iter().map(|cover| cover.1).sum::<f32>()).exp()
}

const BRIGHT: f32 = 0.7; // how much of the light the brightest thing in view should seem to reflect
const MOST: f32 = 2.5; // times that anything gets brighter for that

/// How much brighter to make everything shiny, like a camera does when only darker things are in view
pub fn exposure(layers: &[Layer]) -> f32 {
    let shiny = (layers.iter()).filter(|layer| layer.visible && !layer.clear && layer.shine > 0.);
    let brightest = shiny
        .filter_map(|layer| layer.paint)
        .map(|paint| linear(paint).into_iter().fold(0., f32::max))
        .fold(0., f32::max);
    (BRIGHT / brightest.max(BRIGHT / MOST)).max(1.)
}

/// Change a color from sRGB to amounts of light.
pub fn linear(color: [f32; 3]) -> [f32; 3] {
    color.map(|part| part.powf(2.2))
}

/// A set of shapes that is repeated, such as a standard cell. y points down in it.
#[derive(Default)]
pub struct Kind {
    pub width: f32,
    pub height: f32,
    pub shapes: Vec<(usize, Rect)>,
}

impl Kind {
    pub fn add(&mut self, layer: usize, polygon: &[f32]) {
        self.shapes
            .extend(cut(polygon).into_iter().map(|r| (layer, r)));
    }
}

/// Where a kind is. Bit 0 of turn flips y, and bit 1 flips x.
#[derive(Clone, Copy, Debug)]
pub struct Place {
    pub kind: u16,
    pub turn: u8,
    pub x: f32,
    pub y: f32,
}

/// Turn a box in a layout, where y points down, into one in the scene, where it points up.
pub fn flip([x, y, w, h]: Rect) -> Rect {
    [x, -y - h, w, h]
}

fn placed(kind: &Kind, place: &Place, [x, y, w, h]: Rect) -> Rect {
    let x = if place.turn & 2 != 0 {
        kind.width - x - w
    } else {
        x
    };
    let y = if place.turn & 1 != 0 {
        kind.height - y - h
    } else {
        y
    };
    flip([place.x + x, place.y + y, w, h])
}

/// Everything that is repeated, by the tile that it is in
#[derive(Default)]
pub struct Places {
    pub items: Vec<Place>,
    starts: Vec<u32>,
    pub bounds: Vec<Bounds>,
}

impl Places {
    pub fn new(grid: &Grid, kinds: &[Kind], places: &[Place]) -> Places {
        let outlines: Vec<Rect> = places
            .iter()
            .map(|p| {
                let kind = &kinds[p.kind as usize];
                flip([p.x, p.y, kind.width, kind.height])
            })
            .collect();
        let sorted = sort(grid, &outlines);
        Places {
            items: sorted.order.iter().map(|&i| places[i as usize]).collect(),
            starts: sorted.starts,
            bounds: sorted.bounds,
        }
    }

    /// The boxes of everything in a tile in order of layer, and where each layer starts, with the
    /// total at the end
    pub fn expand(&self, kinds: &[Kind], layers: usize, tile: usize) -> (Vec<Rect>, Vec<u32>) {
        let items = &self.items[self.starts[tile] as usize..self.starts[tile + 1] as usize];
        let each = || {
            items.iter().flat_map(|place| {
                let kind = &kinds[place.kind as usize];
                kind.shapes
                    .iter()
                    .map(move |&(layer, rect)| (layer, placed(kind, place, rect)))
            })
        };
        let mut starts = vec![0u32; layers + 1];
        for (layer, _) in each() {
            starts[layer + 1] += 1;
        }
        for i in 0..layers {
            starts[i + 1] += starts[i];
        }
        let mut next = starts.clone();
        let mut rects = vec![[0.; 4]; starts[layers] as usize];
        for (layer, rect) in each() {
            rects[next[layer] as usize] = rect;
            next[layer] += 1;
        }
        (rects, starts)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn layers_are_darker_below_what_covers_them() {
        let layer = |bottom, cover| Layer {
            bottom,
            top: bottom + 1.,
            color: [0.; 3],
            paint: None,
            shine: 0.,
            visible: true,
            clear: false,
            base: false,
            round: false,
            cover,
        };
        let mut layers = [layer(0., 1.), layer(1., 0.25), layer(3., 0.25)];
        assert_eq!(light(&layers, 4.), 1.);
        assert_eq!(light(&layers, 3.), (-SHADE / 4.).exp());
        assert_eq!(light(&layers, 2.), light(&layers, 3.));
        assert_eq!(light(&layers, 1.5), (-SHADE * 0.375).exp());
        assert_eq!(light(&layers, 1.), (-SHADE / 2.).exp());
        assert_eq!(light(&layers, 0.), light(&layers, 1.)); // the lowest one covers everything
        layers[2].visible = false;
        assert_eq!(light(&layers, 0.), (-SHADE / 4.).exp());
        layers[2] = layer(1., 0.125); // around the same things as the one below it
        assert_eq!(light(&layers, 0.), (-SHADE / 4.).exp());
    }

    #[test]
    fn kinds_are_flipped_and_grouped_by_layer() {
        let mut kind = Kind {
            width: 4.,
            height: 2.,
            shapes: vec![],
        };
        kind.add(1, &[0., 0., 1., 0., 1., 0.5, 0., 0.5]);
        kind.add(0, &[1., 1., 2., 1., 2., 2., 1., 2.]);
        let kinds = [kind];
        let at = |turn, x| Place {
            kind: 0,
            turn,
            x,
            y: 10.,
        };
        let grid = Grid::new(100., 100., 50.);
        let places = Places::new(&grid, &kinds, &[at(0, 10.), at(3, 20.), at(0, 60.)]);

        let (rects, starts) = places.expand(&kinds, 3, 0);
        assert_eq!(starts, [0, 2, 4, 4]);
        assert_eq!(rects[0], [11., -12., 1., 1.]);
        assert_eq!(rects[1], [22., -11., 1., 1.]);
        assert_eq!(rects[2], [10., -10.5, 1., 0.5]);
        assert_eq!(rects[3], [23., -12., 1., 0.5]);
        assert_eq!(places.expand(&kinds, 3, 1).0.len(), 2);
        assert_eq!(places.expand(&kinds, 3, 2).0.len(), 0);
    }
}
