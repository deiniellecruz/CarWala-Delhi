import type { Game } from '../../game/Game';
import type { Garage } from '../../ui/Garage';
import type { Menu, RaceTarget } from '../../ui/Menu';
import { RaceMenu } from './RaceMenu';

export { RaceHud } from './RaceHud';

let menus: RaceMenu | null = null;

/** The menu entry "Circuit race" (Menu.openRace): the chooser, or straight into a room. */
export function openRace(game: Game, menu: Menu, garage: Garage, target?: RaceTarget) {
  menu.race = menus ??= new RaceMenu(game, menu, garage);
  menus.open(target);
}
