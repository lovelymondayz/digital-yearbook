// Local shim for `three.modifiers`.
//
// The upstream package points its `types` field at raw TypeScript sources that
// are not strict-mode clean, so pulling them into our program floods tsc with
// third-party errors. We only consume these classes indirectly through
// quick_flipbook, so a loose declaration is enough and keeps type-check green.
declare module "three.modifiers" {
  export class ModifierStack {
    constructor(mesh?: unknown);
    addModifier(modifier: unknown): void;
    apply(): void;
    destroy(): void;
  }

  export class Bend {
    constructor(...args: unknown[]);
    force: number;
    constraint: unknown;
  }

  export class Twist {
    constructor(...args: unknown[]);
    angle: number;
    vector: unknown;
    center: unknown;
  }

  export class UserDefined {
    constructor(...args: unknown[]);
  }

  export const ModConstant: {
    X: unknown;
    Y: unknown;
    Z: unknown;
    LEFT: unknown;
    RIGHT: unknown;
  };
}
