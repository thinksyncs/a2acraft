// In the atlas projection the camera looks down a shear. Along any single
// pixel ray, the closest sample is exactly the one with the greatest height.
// Resolve visibility once per cached building, never on every animation frame.
export function rasterizeBuilding(image, faces, left, top, scale, lift) {
  const {width, height} = image;
  const pixels = image.data, depths = new Float32Array(width * height).fill(-Infinity);
  for (const {points, heights, rgb, tileRow} of faces) {
    const [[ax, ay], [bx, by], [cx, cy]] = points.map(([x,y]) =>
      [(x-left)*scale-.5, (y-top)*scale-.5]);
    const dx = bx-ax, dy = by-ay, ex = cx-ax, ey = cy-ay;
    const determinant = dx*ey - dy*ex;
    if (Math.abs(determinant) < 1e-8) continue;
    const x0 = Math.max(0, Math.ceil(Math.min(ax,bx,cx)));
    const x1 = Math.min(width-1, Math.floor(Math.max(ax,bx,cx)));
    const y0 = Math.max(0, Math.ceil(Math.min(ay,by,cy)));
    const y1 = Math.min(height-1, Math.floor(Math.max(ay,by,cy)));
    const [a,b,c] = heights;
    for (let y=y0; y<=y1; y++) {
      for (let x=x0; x<=x1; x++) {
        const u = ((x-ax)*ey - (y-ay)*ex) / determinant;
        const v = ((y-ay)*dx - (x-ax)*dy) / determinant;
        if (u < -1e-7 || v < -1e-7 || u+v > 1.0000001) continue;
        const h = a+(b-a)*u+(c-a)*v, index = y*width+x;
        if (h < depths[index]) continue;
        depths[index] = h;
        const i = index*4;
        let tint=1;
        if (tileRow != null) {
          const z=top+(y+.5)/scale+h*lift;
          const tile=z/11+tileRow*.39, column=Math.floor(tile);
          tint=tile-column<.055 ? .83 : 1+.035*Math.sin(tileRow*33+column*127);
        }
        pixels[i] = rgb[0]*tint; pixels[i+1] = rgb[1]*tint; pixels[i+2] = rgb[2]*tint; pixels[i+3] = 255;
      }
    }
  }
}
