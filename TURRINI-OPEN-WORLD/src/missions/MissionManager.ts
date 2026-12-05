import type { Game } from "../core/Game";
import { formatMoney } from "../utils/math";
import { DeliveryMission } from "./DeliveryMission";
import { GetawayMission } from "./GetawayMission";
import { Marker } from "./Marker";
import type { Mission } from "./Mission";
import { RaceMission } from "./RaceMission";
import { TaxiMission } from "./TaxiMission";

const GARAGE_COST = 200;

/**
 * Offers the missions at their start markers, tracks the active one and runs
 * the garage service (repair + respray).
 */
export class MissionManager {
  readonly missions: Mission[];
  active: Mission | null = null;

  private readonly markers: Marker[] = [];
  private garageTimer = 0;
  private garageCooldown = 0;
  private hintCooldown = 0;

  constructor(private readonly game: Game) {
    this.missions = [
      new DeliveryMission(game),
      new TaxiMission(game),
      new RaceMission(game),
      new GetawayMission(game),
    ];
    for (let i = 0; i < 6; i++) this.markers.push(new Marker(game.scene));
  }

  /** Points shown on the minimap: mission starts or the active objective. */
  blips(): { x: number; z: number; color: string }[] {
    const city = this.game.world.city;
    const out: { x: number; z: number; color: string }[] = [];
    if (this.active?.objective && !this.active.objective.hidden) {
      const o = this.active.objective;
      out.push({ x: o.x, z: o.z, color: o.color === "green" ? "#5ee08a" : o.color === "blue" ? "#4da3ff" : o.color === "red" ? "#ff5d5d" : "#ffc24a" });
    } else if (!this.active) {
      for (const m of this.missions) {
        const poi = city.pois[m.poi];
        if (poi && m.state === "idle") out.push({ x: poi.x, z: poi.z, color: "#ffc24a" });
      }
    }
    for (const id of ["garage1", "garage2"]) {
      const poi = city.pois[id];
      if (poi) out.push({ x: poi.x, z: poi.z, color: "#35d0c0" });
    }
    return out;
  }

  update(dt: number): void {
    const game = this.game;
    const city = game.world.city;
    for (const m of this.markers) m.update(dt);
    this.hintCooldown -= dt;

    if (!this.active) {
      for (const m of this.missions) {
        if (m.state === "done" || m.state === "failed") m.state = "idle";
      }
      let i = 0;
      for (const m of this.missions) {
        if (m.state !== "idle") continue;
        const poi = city.pois[m.poi];
        if (!poi) continue;
        const mk = this.markers[i++];
        mk.show(poi.x, poi.z, city.groundHeight(poi.x, poi.z), poi.radius, m.color);
        if (this.insidePoi(poi)) {
          if (m.needsVehicle && !game.player.inVehicle) {
            if (this.hintCooldown <= 0) {
              this.hintCooldown = 5;
              game.hud.toast(`${m.title}: you need a vehicle`, "warn");
            }
            continue;
          }
          this.start(m);
          for (const other of this.markers) other.hide();
          break;
        }
      }
      if (!this.active) for (; i < this.markers.length; i++) this.markers[i].hide();
    } else {
      const o = this.active.objective;
      for (const m of this.markers) m.hide();
      if (o && !o.hidden) {
        const mk = this.markers[0];
        mk.show(o.x, o.z, city.groundHeight(o.x, o.z), o.radius, o.color);
      }
      const active = this.active;
      active.update(dt);
      if (active.state !== "active") this.active = null;
    }

    this.updateGarages(dt);
  }

  private insidePoi(poi: { x: number; z: number; radius: number }): boolean {
    const p = this.game.player.position;
    return Math.hypot(p.x - poi.x, p.z - poi.z) < poi.radius;
  }

  start(m: Mission): void {
    this.active = m;
    m.state = "active";
    m.begin();
    this.game.hud.bannerShow(m.title.toUpperCase(), m.blurb, "info", 2.6);
    this.game.sfx.pickup();
  }

  complete(_m: Mission, reward: number, text: string): void {
    const game = this.game;
    game.addMoney(reward);
    game.stats.missions++;
    game.stats.earned += reward;
    game.hud.bannerShow(text, `+${formatMoney(reward)}`, "win", 3.4);
    game.sfx.jingle();
    game.haptics(60);
  }

  failed(_m: Mission, reason: string): void {
    this.game.hud.bannerShow("MISSION FAILED", reason, "fail", 3);
    this.game.sfx.fail();
  }

  cancel(): void {
    if (this.active) {
      this.active.state = "idle";
      this.active.objective = null;
      this.active = null;
    }
    for (const m of this.markers) m.hide();
  }

  private updateGarages(dt: number): void {
    const game = this.game;
    const v = game.player.vehicle;
    this.garageCooldown -= dt;
    if (!v) {
      this.garageTimer = 0;
      return;
    }
    for (const id of ["garage1", "garage2"]) {
      const poi = game.world.city.pois[id];
      if (!poi || !this.insidePoi(poi) || Math.abs(v.speed) > 2) continue;
      this.garageTimer += dt;
      if (this.garageTimer < 1.2 || this.garageCooldown > 0) return;
      this.garageCooldown = 8;
      this.garageTimer = 0;
      if (game.money < GARAGE_COST) {
        game.hud.toast(`Garage: you need ${formatMoney(GARAGE_COST)}`, "warn");
        return;
      }
      game.spend(GARAGE_COST);
      v.health = 100;
      const watched = game.police.units.some((u) => Math.hypot(u.vehicle.position.x - poi.x, u.vehicle.position.z - poi.z) < 70);
      if (game.police.wanted.wanted && !watched) game.police.clear();
      game.hud.toast(`Garage: repaired & resprayed  -${formatMoney(GARAGE_COST)}`, "good");
      game.sfx.pickup();
      return;
    }
    this.garageTimer = 0;
  }
}
