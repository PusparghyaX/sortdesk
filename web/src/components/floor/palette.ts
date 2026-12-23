// Colours of the model for each theme. The page's own colours stay in globals.css.
import type { Mat } from "./geometry"

export type Theme = "dark" | "light"
export type Palette = {
  mats: Record<Mat, string>
  parcels: string[]
  frame: string
  carrier: string
  box: string[]
  cab: string[]
  tyre: string
  lamp: string
  vacant: string
  shadow: number
  pool: string
  poolAlpha: number
  stuckAlpha: number
  red: string
  accent: string
  beaconOff: string
  marker: string
  /** the bar on a truck's roof: how full it is, and the room left */
  gauge: string
  room: string
  sky: string
  ground: string
  ambient: number
  key: number
  fill: number
  skin: string[]
  hair: string[]
  shirt: string[]
  trousers: string[]
  vest: string[]
  band: string
  cap: string[]
  shoe: string
  robot: { shell: string; joint: string; orange: string; eyes: string }
}

const people = {
  skin: ["#e3b48f", "#d29e76", "#c08a62", "#a87350", "#e9c2a0"],
  hair: ["#1b1816", "#2a211b", "#3a2c22", "#15120f"],
}

export const PALETTE: Record<Theme, Palette> = {
  dark: {
    mats: { slab: "#1b1b19", zone: "#232321", mark: "#45433f", body: "#75736e", steel: "#4b4a46", dark: "#262523", belt: "#33322f", light: "#a19e97", kraft: "#b99c76", glass: "#121314" },
    parcels: ["#c4ab8a", "#b89f7e", "#cfbb9d", "#dfd9ce", "#ad9374"],
    frame: "#6d6b66",
    carrier: "#5b5954",
    box: ["#b7b2a8", "#aea99f", "#bfbab0"],
    cab: ["#9b968c", "#a5a096", "#918c83"],
    tyre: "#171716",
    lamp: "#d8d2c4",
    vacant: "#8d8a83",
    shadow: 0.55,
    pool: "#fff3e0",
    poolAlpha: 0.1,
    stuckAlpha: 0.09,
    red: "#f2777a",
    accent: "#ff6a1a",
    beaconOff: "#5a5853",
    marker: "#e9e5dc",
    gauge: "#2a2826",
    room: "#8d887f",
    sky: "#fff8ee",
    ground: "#3a3632",
    ambient: 1.35,
    key: 2.5,
    fill: 0.5,
    ...people,
    shirt: ["#4a4c50", "#575a5e", "#5e5850", "#41454c", "#6a6660"],
    trousers: ["#33363d", "#3d3b38", "#2c2e33", "#494540"],
    vest: ["#ece7dc", "#e2ddd1", "#f3eee4"],
    band: "#8f8b80",
    cap: ["#f4efe6", "#ece6da", "#f4efe6", "#3a3c41"],
    shoe: "#1d1c1b",
    robot: { shell: "#c4beb3", joint: "#24211f", orange: "#ee5a06", eyes: "#ff9440" },
  },
  light: {
    mats: { slab: "#e9e7e2", zone: "#fbfaf7", mark: "#c4c1b9", body: "#dddbd5", steel: "#b9b7b0", dark: "#7d7b75", belt: "#6b6964", light: "#ffffff", kraft: "#cdb18a", glass: "#4a4c50" },
    parcels: ["#d0b693", "#c6ab87", "#dcc9ab", "#f1ebe1", "#bca17d"],
    frame: "#a5a39c",
    carrier: "#c4c2bc",
    box: ["#ffffff", "#f6f5f2", "#efeeea"],
    cab: ["#d2d0ca", "#c2c0ba", "#dedcd7"],
    tyre: "#4a4946",
    lamp: "#fffdf6",
    vacant: "#8a877f",
    shadow: 0.3,
    pool: "#ffffff",
    poolAlpha: 0.9,
    stuckAlpha: 0.13,
    red: "#c43c3c",
    accent: "#e85a0c",
    beaconOff: "#b5b2aa",
    marker: "#2b2a28",
    gauge: "#3b3936",
    room: "#d3d0c8",
    sky: "#ffffff",
    ground: "#cfcac0",
    ambient: 1.5,
    key: 1.95,
    fill: 0.3,
    ...people,
    shirt: ["#6a7078", "#7d838a", "#857c70", "#5b626c", "#8f8a82"],
    trousers: ["#3f444d", "#504c47", "#383b42", "#5d5750"],
    vest: ["#fbf8f0", "#f1ede2", "#ffffff"],
    band: "#a9a598",
    cap: ["#ffffff", "#fbf8f1", "#ffffff", "#474b52"],
    shoe: "#2c2b29",
    robot: { shell: "#d8d4cb", joint: "#33302d", orange: "#ee5a06", eyes: "#ff8a30" },
  },
}
