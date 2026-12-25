export const characters = [
  {
    id: "seraphina",
    name: "Seraphina",
    description: "Your warm, easygoing bestie",
    sprite: "/assets/sprites/idle.webp",
    greeting: "Hey, bestie. How was your day?",
    plant: "A little care goes a long way.",
  },
  {
    id: "gothic_red",
    name: "Crimson",
    description: "Your lively little sister",
    sprite: "/assets/sprites/crimson/idle.webp",
    greeting: "Big Brother! Look what I made.",
    plant: "Look! I grew this myself!",
  },
  {
    id: "demon_queen",
    name: "Demon Queen",
    description: "An audience with royalty",
    sprite: "/assets/sprites/demon-queen/idle.webp",
    greeting: "Speak, puny mortal.",
    plant: "The garden obeys, puny mortal.",
  },
];
export const characterById = (id) =>
  characters.find((character) => character.id === id) || characters[0];
export const defaultSettings = {
  character: "seraphina",
  behavior: "playful",
  ambient: false,
  memory: true,
  floating: false,
  size: 140,
};
