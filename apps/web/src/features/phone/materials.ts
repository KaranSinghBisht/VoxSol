import {
  CanvasTexture,
  Color,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  RepeatWrapping,
  SRGBColorSpace,
} from 'three';

/** What the phone is made of. */
export interface Materials {
  readonly titanium: MeshPhysicalMaterial;
  readonly steel: MeshStandardMaterial;
  readonly graphite: MeshPhysicalMaterial;
  readonly black: MeshStandardMaterial;
  readonly gloss: MeshPhysicalMaterial;
  readonly copper: MeshStandardMaterial;
  readonly gold: MeshStandardMaterial;
  readonly pouch: MeshPhysicalMaterial;
  readonly clear: MeshPhysicalMaterial;
  readonly edge: MeshPhysicalMaterial;
  readonly plastic: MeshStandardMaterial;
  readonly ceramic: MeshStandardMaterial;
}

/** Fine lines along the metal, as brushing leaves them: only how rough it is changes. */
function brushed(): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 256;
  const pen = canvas.getContext('2d');
  if (pen !== null) {
    let seed = 7;
    for (let y = 0; y < canvas.height; y += 1) {
      seed = (seed * 16807) % 2147483647;
      const rough = 150 + Math.round((seed / 2147483647) * 70);
      pen.fillStyle = `rgb(${String(rough)}, ${String(rough)}, ${String(rough)})`;
      pen.fillRect(0, y, canvas.width, 1);
    }
  }
  const texture = new CanvasTexture(canvas);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.repeat.set(0.3, 3.2);
  return texture;
}

export function createMaterials(): Materials {
  return { ...metals(), ...shells(), ...glasses() };
}

function metals(): Pick<Materials, 'titanium' | 'steel' | 'copper' | 'gold'> {
  return {
    titanium: new MeshPhysicalMaterial({
      color: '#cbc6bc',
      metalness: 1,
      roughness: 0.38,
      roughnessMap: brushed(),
    }),
    steel: new MeshStandardMaterial({ color: '#a7aba9', metalness: 1, roughness: 0.34 }),
    copper: new MeshStandardMaterial({ color: '#c97b45', metalness: 1, roughness: 0.32 }),
    gold: new MeshStandardMaterial({ color: '#d9a94e', metalness: 1, roughness: 0.3 }),
  };
}

function shells(): Omit<Materials, 'titanium' | 'steel' | 'copper' | 'gold' | 'clear' | 'edge'> {
  return {
    graphite: new MeshPhysicalMaterial({
      color: '#2a2d2c',
      metalness: 0.35,
      roughness: 0.52,
      clearcoat: 0.25,
      clearcoatRoughness: 0.45,
    }),
    black: new MeshStandardMaterial({ color: '#0a0b0b', metalness: 0, roughness: 0.55 }),
    gloss: new MeshPhysicalMaterial({
      color: '#030404',
      metalness: 0,
      roughness: 0.08,
      clearcoat: 1,
      clearcoatRoughness: 0.03,
    }),
    pouch: new MeshPhysicalMaterial({
      color: '#16191a',
      metalness: 0.2,
      roughness: 0.46,
      clearcoat: 0.6,
      clearcoatRoughness: 0.3,
    }),
    plastic: new MeshStandardMaterial({ color: '#8f8c86', metalness: 0.1, roughness: 0.6 }),
    ceramic: new MeshStandardMaterial({ color: '#b49a78', metalness: 0, roughness: 0.55 }),
  };
}

function glasses(): Pick<Materials, 'clear' | 'edge'> {
  return {
    clear: new MeshPhysicalMaterial({
      color: '#9fb4ae',
      metalness: 0,
      roughness: 0.05,
      specularIntensity: 0.6,
      transparent: true,
      opacity: 0.2,
      depthWrite: false,
    }),
    edge: new MeshPhysicalMaterial({
      color: '#c3d2ce',
      metalness: 0,
      roughness: 0.1,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    }),
  };
}

/** A picture drawn by hand, as a texture that stays sharp when it is seen at an angle. */
export function picture(canvas: HTMLCanvasElement, sharpness: number): CanvasTexture {
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = sharpness;
  return texture;
}

/** The lit screen: it shows its picture exactly as drawn, whatever the light. */
export function screenMaterial(texture: CanvasTexture): MeshBasicMaterial {
  return new MeshBasicMaterial({ map: texture, color: new Color('#ffffff'), toneMapped: false });
}
