//! Boxes, the tiles that they are sorted into, and polygons cut up into boxes.

/// A box on a layer as x, y, width, and height. In the renderer, y points up.
pub type Rect = [f32; 4];

/// Cut a polygon with only horizontal and vertical edges into boxes. The points are x, y, x, y, ...
pub fn cut(points: &[f32]) -> Vec<Rect> {
    let corners: Vec<[f32; 2]> = points.as_chunks().0.to_vec();
    let mut levels: Vec<f32> = corners.iter().map(|p| p[1]).collect();
    levels.sort_by(f32::total_cmp);
    levels.dedup();

    let mut done: Vec<Rect> = Vec::new();
    let mut open: Vec<Rect> = Vec::new(); // the ones that reach the bottom of the current band
    for band in levels.windows(2) {
        let (low, high) = (band[0], band[1]);
        let mut sides: Vec<f32> = (0..corners.len())
            .map(|i| (corners[i], corners[(i + 1) % corners.len()]))
            .filter(|(a, b)| a[0] == b[0] && a[1].min(b[1]) <= low && a[1].max(b[1]) >= high)
            .map(|(a, _)| a[0])
            .collect();
        sides.sort_by(f32::total_cmp);

        let mut next = Vec::new();
        for pair in sides
            .as_chunks::<2>()
            .0
            .iter()
            .filter(|pair| pair[0] < pair[1])
        {
            let (x, width) = (pair[0], pair[1] - pair[0]);
            match open.iter().position(|r| r[0] == x && r[2] == width) {
                Some(i) => {
                    let mut taller = open.swap_remove(i);
                    taller[3] = high - taller[1];
                    next.push(taller);
                }
                None => next.push([x, low, width, high - low]),
            }
        }
        done.append(&mut open);
        open = next;
    }
    done.append(&mut open);
    done
}

/// The area that some boxes cover, as the lowest and highest x and y
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Bounds {
    pub min: [f32; 2],
    pub max: [f32; 2],
}

impl Bounds {
    pub const EMPTY: Bounds = Bounds {
        min: [f32::INFINITY; 2],
        max: [f32::NEG_INFINITY; 2],
    };

    pub fn is_empty(&self) -> bool {
        self.min[0] > self.max[0]
    }

    /// How long it is from one corner to the opposite one, between the lowest and highest z of it
    pub fn across(&self, [low, high]: [f32; 2]) -> f32 {
        let [x, y] = std::array::from_fn(|i| self.max[i] - self.min[i]);
        (x * x + y * y + (high - low).powi(2)).sqrt()
    }

    pub fn add(&mut self, r: &Rect) {
        for axis in 0..2 {
            self.min[axis] = self.min[axis].min(r[axis]);
            self.max[axis] = self.max[axis].max(r[axis] + r[axis + 2]);
        }
    }
}

/// Square tiles over the whole scene, which starts at 0, 0 and goes down to -height
#[derive(Clone, Copy, Debug)]
pub struct Grid {
    size: f32,
    across: usize,
    down: usize,
}

impl Grid {
    pub fn new(width: f32, height: f32, size: f32) -> Grid {
        let count = |length: f32| (length / size).ceil().max(1.0) as usize;
        Grid {
            size,
            across: count(width),
            down: count(height),
        }
    }

    pub fn len(&self) -> usize {
        self.across * self.down
    }

    /// Where a tile is
    pub fn cell(&self, tile: usize) -> Rect {
        let [column, row] = [tile % self.across, tile / self.across].map(|i| i as f32);
        [
            column * self.size,
            -(row + 1.) * self.size,
            self.size,
            self.size,
        ]
    }

    /// The tile that the middle of a box is in, or the closest one to it
    pub fn tile_of(&self, r: &Rect) -> usize {
        // Casting to an integer turns negative numbers into 0.
        let column = ((r[0] + r[2] / 2.0) / self.size) as usize;
        let row = (-(r[1] + r[3] / 2.0) / self.size) as usize;
        row.min(self.down - 1) * self.across + column.min(self.across - 1)
    }
}

/// An order for items that puts the ones in the same tile together
pub struct Sorted {
    pub order: Vec<u32>,
    /// Where each tile starts in the order, with the total at the end
    pub starts: Vec<u32>,
    pub bounds: Vec<Bounds>,
}

pub fn sort(grid: &Grid, rects: &[Rect]) -> Sorted {
    let mut starts = vec![0u32; grid.len() + 1];
    let mut bounds = vec![Bounds::EMPTY; grid.len()];
    for r in rects {
        let tile = grid.tile_of(r);
        starts[tile + 1] += 1;
        bounds[tile].add(r);
    }
    for i in 0..grid.len() {
        starts[i + 1] += starts[i];
    }
    let mut next = starts.clone();
    let mut order = vec![0u32; rects.len()];
    for (i, r) in rects.iter().enumerate() {
        let at = &mut next[grid.tile_of(r)];
        order[*at as usize] = i as u32;
        *at += 1;
    }
    Sorted {
        order,
        starts,
        bounds,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn area(rects: &[Rect]) -> f32 {
        rects.iter().map(|r| r[2] * r[3]).sum()
    }

    #[test]
    fn a_rectangle_is_one_box() {
        // With extra points along its edges, as the cells have
        let points = [0., 0., 2., 0., 5., 0., 5., 1., 5., 3., 0., 3.];
        assert_eq!(cut(&points), [[0., 0., 5., 3.]]);
    }

    #[test]
    fn a_u_shape_keeps_its_gap() {
        let points = [
            0., 0., 5., 0., 5., 4., 4., 4., 4., 1., 1., 1., 1., 4., 0., 4.,
        ];
        let rects = cut(&points);
        assert_eq!(rects.len(), 3);
        assert_eq!(area(&rects), 11.);
        assert!(
            !rects
                .iter()
                .any(|r| r[0] < 2. && r[0] + r[2] > 2. && r[1] + r[3] > 2.)
        );
    }

    #[test]
    fn direction_does_not_matter() {
        let points = [0., 0., 3., 0., 3., 1., 1., 1., 1., 2., 0., 2.];
        let backward: Vec<f32> = points.chunks(2).rev().flatten().copied().collect();
        assert_eq!(area(&cut(&points)), 4.);
        assert_eq!(cut(&points), cut(&backward));
    }

    #[test]
    fn a_tile_has_what_is_in_its_cell() {
        let grid = Grid::new(20., 30., 10.);
        assert_eq!(grid.cell(3), [10., -20., 10., 10.]);
        assert!((0..grid.len()).all(|tile| grid.tile_of(&grid.cell(tile)) == tile));
    }

    #[test]
    fn sorting_keeps_every_box_and_its_bounds() {
        let grid = Grid::new(20., 10., 10.);
        // The last one is outside, and the third is longer than a tile.
        let rects = [
            [12., -4., 1., 1.],
            [1., -4., 1., 1.],
            [0., -2., 18., 1.],
            [30., 5., 1., 1.],
        ];
        let sorted = sort(&grid, &rects);
        assert_eq!(sorted.starts, [0, 2, 4]);
        assert_eq!(sorted.order, [1, 2, 0, 3]);
        assert_eq!(
            sorted.bounds[0],
            Bounds {
                min: [0., -4.],
                max: [18., -1.]
            }
        );
    }
}
