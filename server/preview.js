const preview = [
  ['starfall', 'Starfall Patrol', '1983', 'Northstar Amusements', 'Space shooter', 'Hold the line at the edge of the solar system. Fly through waves of raiders, thread the gaps, and make every shot count.'],
  ['neon', 'Neon Speedway', '1986', 'Overdrive Works', 'Racing', 'Race through a neon-lit city and reach the next checkpoint before the clock runs out.'],
  ['temple', 'Temple Runway', '1984', 'Cobalt Coin', 'Platformer', 'Cross a ruined sky temple and collect the lost relics before the final bridge collapses.'],
  ['vector', 'Vector Strike', '1981', 'Signal Systems', 'Space shooter', 'Pilot a vector fighter through a field of spinning debris and clear a path back to base.'],
  ['bubble', 'Bubble Circuit', '1987', 'Studio Prism', 'Puzzle', 'Connect colorful bubbles before the board fills. A single well-placed shot can start a chain reaction.'],
  ['midnight', 'Midnight Rally', '1988', 'Overdrive Works', 'Racing', 'Drive a mountain course at night, where every blind turn costs time.'],
  ['orbit', 'Orbit Breaker', '1982', 'Northstar Amusements', 'Action', 'Keep the ball in orbit and chip through the station’s shield one layer at a time.'],
  ['tidal', 'Tidal Force', '1989', 'Cobalt Coin', 'Action', 'Steer a rescue sub through shifting currents and bring the crew back to the surface.'],
];

export const previewGames = preview.map(([id, title, year, maker, genre, description], index) => ({
  id, title, year, maker, genre, description, index, demo: true,
  players: index % 3 === 2 ? 1 : 2,
  orientation: index % 4 === 1 ? 'horizontal' : 'vertical',
}));
