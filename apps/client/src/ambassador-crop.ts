/** Face framing in the supplied artwork, not in the surrounding card frame.
 * Coordinates are fractions of artwork width/height; size is a fraction of height.
 * Per-printing anchors avoid hands, distant bodies and background characters.
 */
const faces:Record<string,readonly [number,number,number]>={
  'bester.webp':[.68,.44,.80],
  'bester_(ambassador).webp':[.55,.46,.85],
  'jeffrey_sinclair.webp':[.40,.43,.82],
  'delenn.webp':[.42,.41,.68],
  "g'kar.webp":[.51,.26,.30],
  'londo_mollari.webp':[.50,.42,.80],
  "kalika_qwal'mizra.webp":[.59,.42,.82],
  'neroon.webp':[.65,.39,.59],
  'neroon_(ambassador).webp':[.65,.42,.61],
  'lord_refa_(ambassador).webp':[.66,.43,.82],
  'lord_refa.webp':[.45,.42,.76],
  'william_morgan_clark_(ambassador).webp':[.52,.26,.50],
  'william_morgan_clark.webp':[.68,.40,.45],
  'na_far_(ambassador).webp':[.30,.37,.72],
  "na'far.webp":[.50,.46,.84],
};
export function ambassadorCrop(width:number,height:number,imageFile?:string|null){
  const [cx,cy,scale]=faces[imageFile?.split(/[\\/]/).pop()?.toLowerCase()??'']??[.5,.4,.78];
  const size=Math.min(width,height,height*scale);
  return {x:Math.max(0,Math.min(width-size,width*cx-size/2)),y:Math.max(0,Math.min(height-size,height*cy-size/2)),size};
}
export function paintAmbassadorFace(context:CanvasRenderingContext2D,image:HTMLImageElement,imageFile:string|null|undefined,x:number,y:number,size:number){
  const crop=ambassadorCrop(image.naturalWidth,image.naturalHeight,imageFile);
  context.save();
  context.beginPath();
  context.roundRect(x,y,size,size,Math.min(6,size*.2));
  context.clip();
  context.drawImage(image,crop.x,crop.y,crop.size,crop.size,x,y,size,size);
  context.restore();
}
