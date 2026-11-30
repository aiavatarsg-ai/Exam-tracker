import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Uncooked — From cooked to booked",
    short_name: "Uncooked",
    description: "Bylance Technologies’ secure syllabus tracker, flashcards, PYQs, and leaderboard.",
    start_url: "/",
    display: "standalone",
    background_color: "#f7eedf",
    theme_color: "#17211c",
    icons: [
      { src: "/icon.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/brand/uncooked-icon-dark.png", sizes: "480x480", type: "image/png", purpose: "maskable" },
    ],
  };
}
