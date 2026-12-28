<p align="center">
  <img src="docs/images/game/hero.webp" alt="A supercar firing its nitro down a wet Chandni Chowk at night" width="100%">
</p>

# Carwala

**An open-world driving game set in the real streets of Delhi. It runs in your browser.**

### [▶ Play it now](https://carwala-delhi.vercel.app)

Nothing to install and no login. It needs a laptop, computer or tablet: a keyboard or a controller is best, and tablets get on-screen pedals. On a phone you get a page with a button to share the link.

The city is built from OpenStreetMap: Old Delhi's bazaars, the Yamuna and its ghats, Connaught Place and India Gate, Lodhi Road, South Extension, Hauz Khas, the NH-48 expressway and Indira Gandhi Airport, joined into one map about 20 km wide and 14 km deep. You can drive across all of it without a loading screen: about 1,950 km of road and more than 100,000 buildings, shared with autos, buses, cows, food carts and crowds. Lakes and the river are real water: cars splash in, float, drift with the current and drive out again.

**Contents:** [What's in it](#whats-in-it) · [The models](#the-models-free-to-look-at-easy-to-reuse) · [Controls](#controls) · [Run it yourself](#run-it-yourself) · [How it works](#how-it-works) · [Build your own city](#build-the-city-from-openstreetmap) · [Performance](#performance) · [Multiplayer](#multiplayer-server) · [Contributing](#contributing) · [Credits and licences](#credits-and-licences)

## What's in it

| | |
| --- | --- |
| <img src="docs/images/game/india-gate.webp" alt="A supercar in front of India Gate at dusk" width="420"> | **A real city.** Streets, buildings and monuments stand where they stand in Delhi. The Red Fort, Jama Masjid, India Gate, Humayun's Tomb, Jantar Mantar and more are modelled one by one. |
| <img src="docs/images/game/airport-plane.webp" alt="A hatchback beside an airliner at the airport" width="420"> | **An airport you can drive around.** Park next to an airliner on the apron among fuel trucks and baggage carts, or drive past the taxis at Terminal 3. |
| <img src="docs/images/game/runway-run.webp" alt="A speed run on the runway at 177 km/h" width="420"> | **A runway to find your top speed.** The board times 0-100, 0-200 and the quarter mile, and keeps your top speed. |
| <img src="docs/images/game/race.webp" alt="A street race against rivals" width="420"> | **Races and events.** Sprints, circuits, time trials, checkpoint rushes, deliveries and old-film Omni kidnappings (grab the builder, shake off his black Fortuner), and gang chases where you and your mates run a black Fortuner off the road, 96 events in all, against computer rivals on Easy, Medium or Hard, or against the clock. Rivals have names and driving styles: they defend, use nitro and crack under pressure. Tuck in behind one for a slipstream. |
| <img src="docs/images/game/circuit.webp" alt="The grid at Buddh International Circuit" width="420"> | **A real race circuit.** All 5.1 km of Buddh International Circuit, a mode of its own beside the city. Up to ten cars, any vehicle, tyres that heat up and wear out, pit stops, changing weather, and crashes that take the bonnet off. Alone against computer drivers or with friends. |
| <img src="docs/images/game/garage.webp" alt="The garage with a sports coupe on show" width="420"> | **22 vehicles and a garage.** From an auto rickshaw to a tank. Tune the engine and tyres, then change paint, wheels, livery, spoilers, stance, tint, underglow, horn and number plate. |
| <img src="docs/images/game/driver-seat.webp" alt="The view from the driver's seat" width="420"> | **A driver's seat in every one of them.** Live dials, a working mirror, hands on the wheel, and wipers when it rains. |
| <img src="docs/images/game/rain.webp" alt="A supercar in the rain at night in Chandni Chowk" width="420"> | **Day, night and weather.** The sun sets, the shops light up and the roads turn wet and slippery in the rain. It can also haze over, fog up or blow dust. Off the road, tyres raise dust and leave tracks, or throw mud when it rains. |
| <img src="docs/images/game/chandni-chowk.webp" alt="Driving through Chandni Chowk with the game's display on" width="420"> | **Traffic that behaves like traffic.** It overtakes, honks, squeezes through and makes way when you horn. People, cows and street dogs share the road, toll plazas take their fee, and the barriers come down when a train is due. They have 620 things to shout at you in Hindi, and don't repeat themselves. On the footpath people greet each other, haggle, queue for chai, take selfies, ask the way and help someone up. They thank you for letting them cross, hold their ears if you lean on the horn, and crowd round a car worth a photo. |
| | **Water you can play in.** Cars float, skim along on their own bow wave with nitro, and skip off the surface after a jump. A long run on the water pays by the metre. |
| | **A dice for when you can't decide.** Roll it on the big map and it takes you somewhere worth seeing: a monument, a ghat, the runway, a stunt ramp. |
| <img src="docs/images/game/tank.webp" alt="The tank on the lawns by the Red Fort" width="420"> | **And some trouble.** Armed gangs on foot and in black SUVs, who also chase and shoot at each other, a gun truck with a heavy machine gun, and a tank that flattens cars and fires its cannon. Flashes light the road, bullets ricochet and leave holes, brass bounces on the tarmac, and the guns are real recordings. |

## The models: free to look at, easy to reuse

Every 3D model made for the game is also in this repository as a standard `.glb`, with real sizes in metres, named parts and plain materials. Drop one into Blender, Unity, Godot or three.js.

**[See the full catalogue with pictures, sizes and downloads →](docs/MODELS.md)**

|   |   |   |   |
| :---: | :---: | :---: | :---: |
| <a href="models/vehicles/chhotu.glb"><img src="docs/images/models/vehicles/chhotu.webp" alt="Naruti 800" width="200"></a><br>Naruti 800 | <a href="models/vehicles/tuktuk.glb"><img src="docs/images/models/vehicles/tuktuk.webp" alt="Gajaj RE Compact" width="200"></a><br>Gajaj RE Compact | <a href="models/vehicles/bullet.glb"><img src="docs/images/models/vehicles/bullet.webp" alt="Koyal Enfield Classic 350" width="200"></a><br>Koyal Enfield Classic 350 | <a href="models/vehicles/dabba.glb"><img src="docs/images/models/vehicles/dabba.webp" alt="Naruti Omni" width="200"></a><br>Naruti Omni |
| <a href="models/vehicles/wagonr.glb"><img src="docs/images/models/vehicles/wagonr.webp" alt="Naruti Wagon R" width="200"></a><br>Naruti Wagon R | <a href="models/vehicles/dzire.glb"><img src="docs/images/models/vehicles/dzire.webp" alt="Naruti Dzire" width="200"></a><br>Naruti Dzire | <a href="models/vehicles/bijli.glb"><img src="docs/images/models/vehicles/bijli.webp" alt="Bata Tiago EV" width="200"></a><br>Bata Tiago EV | <a href="models/vehicles/ertiga.glb"><img src="docs/images/models/vehicles/ertiga.webp" alt="Naruti Ertiga" width="200"></a><br>Naruti Ertiga |
| <a href="models/vehicles/badshah.glb"><img src="docs/images/models/vehicles/badshah.webp" alt="Gonda City" width="200"></a><br>Gonda City | <a href="models/vehicles/nexon.glb"><img src="docs/images/models/vehicles/nexon.webp" alt="Bata Nexon" width="200"></a><br>Bata Nexon | <a href="models/vehicles/creta.glb"><img src="docs/images/models/vehicles/creta.webp" alt="Byundai Creta" width="200"></a><br>Byundai Creta | <a href="models/vehicles/shera.glb"><img src="docs/images/models/vehicles/shera.webp" alt="Nahindra Scorpio-N" width="200"></a><br>Nahindra Scorpio-N |
| <a href="models/vehicles/thar.glb"><img src="docs/images/models/vehicles/thar.webp" alt="Nahindra Thar" width="200"></a><br>Nahindra Thar | <a href="models/vehicles/fortuner.glb"><img src="docs/images/models/vehicles/fortuner.webp" alt="Royota Fortuner" width="200"></a><br>Royota Fortuner | <a href="models/vehicles/toofan.glb"><img src="docs/images/models/vehicles/toofan.webp" alt="Wolkswagen Polo GTI" width="200"></a><br>Wolkswagen Polo GTI | <a href="models/vehicles/kitsune.glb"><img src="docs/images/models/vehicles/kitsune.webp" alt="Royota GR86" width="200"></a><br>Royota GR86 |
| <a href="models/vehicles/aandhi.glb"><img src="docs/images/models/vehicles/aandhi.webp" alt="Gord Mustang GT" width="200"></a><br>Gord Mustang GT | <a href="models/vehicles/raftaar.glb"><img src="docs/images/models/vehicles/raftaar.webp" alt="Bamborghini Huracán" width="200"></a><br>Bamborghini Huracán | <a href="models/vehicles/armado.glb"><img src="docs/images/models/vehicles/armado.webp" alt="Nahindra Armado" width="200"></a><br>Nahindra Armado | <a href="models/vehicles/beast.glb"><img src="docs/images/models/vehicles/beast.webp" alt="Badillac The Beast" width="200"></a><br>Badillac The Beast |
| <a href="models/vehicles/f1.glb"><img src="docs/images/models/vehicles/f1.webp" alt="Gerrari SF-25" width="200"></a><br>Gerrari SF-25 | <a href="models/vehicles/arjun.glb"><img src="docs/images/models/vehicles/arjun.webp" alt="BRDO Arjun Mk1A" width="200"></a><br>BRDO Arjun Mk1A |   |   |

<p align="center">
  <a href="docs/MODELS.md#landmarks"><img src="docs/images/models/landmarks.webp" alt="Models of Delhi's monuments" width="49%"></a>
  <a href="docs/MODELS.md#city-traffic"><img src="docs/images/models/traffic.webp" alt="Models of city traffic" width="49%"></a>
  <a href="docs/MODELS.md#people"><img src="docs/images/models/people.webp" alt="Models of people" width="49%"></a>
  <a href="docs/MODELS.md#street-furniture"><img src="docs/images/models/props.webp" alt="Models of street furniture" width="49%"></a>
</p>

There are also planes, trains, animals and garage parts. Vehicle names are parodies: the shapes are modelled on real vehicles, and the real names and trademarks belong to their owners.

## Races

- **Finding the way:** arrow boards mark the junctions, the GPS line follows the race route, and an arrow points to the next checkpoint. The game warns you when you go the wrong way or miss one.
- **Live standings:** your position, the gaps in seconds, and your splits against your best time.
- **Nitro:** overtakes and close passes fill it up.
- **Stuck?** <kbd>R</kbd> puts the car back on the road. In a race it costs 3 seconds.
- **At the finish:** the results list what earned you money. <kbd>Enter</kbd> starts the next race, <kbd>R</kbd> is a rematch.

Some races are worth a look for the place alone: laps of Terminal 3, a drag race on the airport runway, and long runs on the Ring Road and NH-48.

### Circuit races

Buddh International Circuit is not on the city map. Open it from the title menu, or as **Circuit race** when you play online.

- **The room:** 1 to 20 laps, up to ten cars, computer drivers of three levels in the empty places. Cars can crash into each other or pass through as ghosts. Damage is full, light or off: crashes and fire make a car slower and harder to hold, but it always drives. The host picks the time of day and the weather, which can change in mid-race.
- **Your car:** any of the 22 vehicles. All are at full tune, so you choose only the paint, the number and the tyres.
- **Tyres:** soft is quick and short-lived, hard is slow and lasts, medium lies between. Intermediates are for a damp track and wets for standing water. They need heat to grip, lose it when they overheat, but never burst.
- **Driving help:** on **Easy**, the default, the car slows down for corners and for cars ahead, helps you turn and keeps you on the road. Arrows on the road show the way: green to go, amber to ease off, red to brake. **Brakes only** leaves the steering to you, **Off** leaves you everything. Change it in the race lobby or in Settings.
- **Pit stops:** press <kbd>P</kbd> to stop on this lap. On Easy the car then drives in by itself; otherwise follow the green lane. Choose the next set on the way with <kbd>1</kbd> to <kbd>5</kbd> or <kbd>Q</kbd> <kbd>E</kbd>. The crew changes the wheels and repairs the car.
- **Rules:** jump starts, track limits, pit lane speed and flags all count, as time penalties.
- **Mirror:** on by default; <kbd>G</kbd> switches it off and on.
- **Off the track:** grass and gravel slow you down, but you can always drive out. <kbd>R</kbd> puts you back on the track.
- **Lost the page?** Load it again within 45 seconds and your car is still there, with the same tyres and damage.

## Controls

| Action | Keyboard | Controller |
| --- | --- | --- |
| Accelerate, brake and reverse | <kbd>W</kbd> <kbd>S</kbd> or <kbd>↑</kbd> <kbd>↓</kbd> | RT, LT |
| Steer | <kbd>A</kbd> <kbd>D</kbd> or <kbd>←</kbd> <kbd>→</kbd> | Left stick |
| Handbrake | <kbd>Space</kbd> | A |
| Nitro (standard on the GR86, Mustang, Huracán and F1 car; other cars fit it in the garage) | <kbd>Shift</kbd> | B |
| Horn | <kbd>H</kbd> | L3 |
| Look back | <kbd>B</kbd> | R3 |
| Mirror, in circuit races | <kbd>G</kbd> | D-pad down |
| Change camera | <kbd>C</kbd> | X |
| Driving assists: Arcade, Simulation, Drift | <kbd>P</kbd> | |
| Put the car back on the road | <kbd>R</kbd> | Y |
| Map: click to set a route or travel, <kbd>R</kbd> to roll the dice | <kbd>Tab</kbd> | View |
| Garage | <kbd>V</kbd> | D-pad left |
| Start an event, use the metro | <kbd>Enter</kbd> or <kbd>F</kbd> | D-pad up |
| Fire (gun truck and tank) | Left mouse button or <kbd>X</kbd> | RB |
| Tank: missile, machine gun | <kbd>Z</kbd>, right mouse button | D-pad right, LB |
| Pause | <kbd>Esc</kbd> | Menu |
| Controls card, mute, performance figures | <kbd>F1</kbd>, <kbd>M</kbd>, <kbd>F3</kbd> | |

Gears change by themselves. The driving keys can be changed under Pause → Controls.

## Run it yourself

You need [Node.js](https://nodejs.org) 23.6 or newer and [Rust](https://rustup.rs) with the WebAssembly target.

```bash
rustup target add wasm32-unknown-unknown
npm install
npm run dev
```

Open http://localhost:5180. The first start compiles the physics. The city is already built in this repository.

| Command | What it does |
| --- | --- |
| `npm run dev` | Build the physics (and any part of the city that is missing), then start the development server |
| `npm run build` | The same, then type-check and write the finished game to `dist/` |
| `npm run build:web` | Type-check and build from the physics and maps already in the repository; no Rust needed |
| `npm test` | Physics tests, server tests, and a check of the built WebAssembly |
| `npm run check` | The game's own checks: crowds, traffic, water and maps, without a screen |
| `npm run typecheck` | TypeScript only |
| `npm run server` | Start the multiplayer server |

Add `?track` to the address for an empty test ground with every physics setting on sliders, or `?webgl` to force WebGL 2.

## How it works

```mermaid
flowchart LR
  OSM[(OpenStreetMap extracts<br/>data/osm)] -->|scripts/map| Tiles[(256 m tiles<br/>public/maps)]
  Specs[Vehicle and people specs<br/>scripts/cars, traffic, people] --> Meshes[(Packed meshes<br/>public)]
  subgraph Browser
    Game[Game<br/>TypeScript] <-->|controls in, car state out| Sim[Physics<br/>Rust to WebAssembly]
    Game --> Render[three.js<br/>WebGPU or WebGL 2]
  end
  Tiles -->|streamed around the car| Game
  Meshes --> Game
  Game <-->|WebSocket| Server[Rooms, races, leaderboards<br/>Rust server]
```

- **Physics** is Rust compiled to WebAssembly: Rapier 3D with a tyre and vehicle model of its own, stepped 120 times a second whatever the frame rate.
- **The picture** is three.js on WebGPU, falling back to WebGL 2. The sky, wet roads and materials are written in three's shading language.
- **The city** is cut into 256-metre squares. The ones around the car are loaded and the ones behind it are dropped.
- **The vehicles** are generated by code from measured side profiles, which is why they can also be exported as clean models.
- **Saves** stay in your browser.

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) is a guide to the code; the long version, with the reasoning, is in [docs/ENGINEERING.md](docs/ENGINEERING.md). [PLAN.md](PLAN.md) tracks what is built and what is not.

### Where things are

| Folder | Contents |
| --- | --- |
| `src/` | The game: `game` (rules, races, saves), `city` (traffic, people, gangs), `world` (map streaming), `cars` and `car`, `render`, `env` (sky and weather), `ui`, `net`, `audio` |
| `crates/carwala-sim/` | Physics, in Rust |
| `crates/carwala-server/` | Multiplayer server, in Rust |
| `scripts/map/` | OpenStreetMap to map tiles |
| `scripts/cars/`, `scripts/traffic/`, `scripts/people/` | Build the vehicles and people |
| `scripts/models/` | Export every model as `.glb`, with its picture |
| `data/osm/` | The OpenStreetMap extracts the city and the circuit are built from |
| `public/` | What the game downloads: maps, meshes, sounds, fonts |
| `models/` | The exported models. Not part of the game's build |
| `docs/` | Model catalogue, engineering notes, pictures |

## Build the city from OpenStreetMap

The extracts are in `data/osm/`, so building the map needs no download. The city is built in seven parts, then joined, which takes about ten minutes:

```bash
npm run map
```

To take a newer copy of one part from the public Overpass servers and rebuild it:

```bash
npm run map:fetch central
npm run map:zone central
npm run map:merge
```

The parts and their corners are in [`scripts/map/zones.ts`](scripts/map/zones.ts), and their names for the player in [`src/world/zones.ts`](src/world/zones.ts). To add your own neighbourhood, give it an entry in both, then fetch it, build it and merge. Roads, buildings, parks and railways come from the data; well-known monuments are modelled in [`scripts/map/landmarks.ts`](scripts/map/landmarks.ts) and its neighbours.

## Performance

The game starts on the highest picture quality and adjusts itself to the machine:

- the resolution drops a little when frames run late, and comes back when there is room;
- if that isn't enough, ambient occlusion and some street clutter go, and as a last resort it holds a steady half rate;
- distant blocks, cars and people swap to simple stand-ins;
- shaders are prepared on the loading screen, so new things don't stutter in.

If it still feels slow, choose Medium or Low under Pause → Settings → Graphics. <kbd>F3</kbd> shows the frame rate.

## Multiplayer server

Free roam rooms for up to 16 drivers and circuit races for up to 10, races with a shared start, leaderboards with ghosts, and checks that turn away impossible lap times.

```bash
npm run server
```

It listens on port 8787 (`PORT` changes that) and keeps its data in one JSON file, `server-data/db.json` (`CARWALA_DATA` changes that). The development server passes `/api` and `/ws` on to it. In the game, choose Play online, then create a room and share its five-character code.

A copy of the game built without a server hides the online menu. [DEPLOY.md](DEPLOY.md) explains how to put both online.

## Contributing

Bug reports, fixes, new vehicles and new neighbourhoods are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) has the setup, good first changes and the few house rules, and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) shows how the code fits together. You don't need Rust to work on the game itself.

Before you send a pull request, run `npm run typecheck` and `npm run check`. For anything drawn on screen, compare the frame rate before and after (<kbd>F3</kbd>) and say what you measured.

## Credits and licences

### Licence

- **Code:** [MIT](LICENSE). Use it for anything, as long as you keep the copyright notice.
- **3D models:** [CC BY 4.0](models/LICENSE.txt), for everything in `models/` and the game's packed copies (`public/cars`, `public/people.bin`, `public/traffic.bin`, `public/planes.bin`). Use them in any project, commercial ones too, and give credit:

  > "Carwala models" by Vaibhav Gupta, https://github.com/vaibhavgupta5/CarWala-Delhi, CC BY 4.0

These parts come from others and keep their own terms:

| Part | Source | Terms |
| --- | --- | --- |
| Map data (`data/osm`, `public/maps`, `public/circuits`) | © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors | Open Database License (ODbL) |
| Hindi voices (`public/voices`, `public/voicepack`) | Made with the Piper voices Pratham and Priyamvada, from [rhasspy/piper-voices](https://huggingface.co/rhasspy/piper-voices) | CC BY-NC-SA 4.0: **non-commercial use only**, shared under the same terms |
| People (`public/people.bin`, `models/people`) | Bodies, clothes, hair and skins based on [MakeHuman](https://github.com/makehumancommunity/makehuman) community assets | CC0 |
| Sound effects | Freesound recordings, listed in [public/audio/CREDITS.md](public/audio/CREDITS.md) | CC0 |
| Menu music | "The Last Laugh" by AberrantRealities, from Pixabay | Pixabay Content License: for use in the game, not as a separate track |
| Fonts (`public/fonts`) | Barlow Condensed, Saira Stencil One, Noto Sans Devanagari | SIL Open Font License 1.1 |
| Planes (`models/planes`) | Based on ["Jet airplane"](https://opengameart.org/content/jet-airplane) by weirdybeardyman, from OpenGameArt; reshaped and repainted. The airlines are fictional | CC0 for the original (`passenger-jet-original.glb`), CC BY 4.0 for the others |

The landmark models stand on footprints taken from OpenStreetMap, so credit it when you reuse them.

Vehicles are modelled on real ones under changed names, with no logos. Their real names and trademarks belong to their owners. This is a fan project and is not connected to any maker, person or place shown.
