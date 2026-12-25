// The color that each material reflects in daylight, from its measured optical constants
// (refractiveindex.info). All of them are inside glass, where they reflect less than in air.
export const LOOKS = {
  SILICON: "#7d8290", // also doped
  SILICIDE: "#878787", // from CoSi2 in red light, since there isn't more to go by, so it is gray
  TUNGSTEN: "#a7a39c",
  COPPER: "#f4c2ae",
  NITRIDE: "#616775", // on silicon, since it is clear
  GLASS: "#343535", // in air
};
