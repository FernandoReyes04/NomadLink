package main

import (
	"bytes"
	"encoding/binary"
	"image"
	"image/color"
	"image/png"
	"math"
	"os"
	"path/filepath"
)

// Genera un icono .ico multi-resolución (256, 64, 48, 32, 16) estilo macOS Tahoe Liquid Glass
// con dos nodos Peer-to-Peer enlazados, listo para incrustar en P2P.exe y bandeja de Windows.
func renderP2PIcon(size int) *image.NRGBA {
	img := image.NewNRGBA(image.Rect(0, 0, size, size))
	s := float64(size)
	margin := s * 0.05
	radius := s * 0.22

	// Helpers de distancia con anti-aliasing suave
	roundedRectAlpha := func(x, y, x0, y0, x1, y1, r float64) float64 {
		cx := math.Max(x0+r, math.Min(x, x1-r))
		cy := math.Max(y0+r, math.Min(y, y1-r))
		dx := x - cx
		dy := y - cy
		dist := math.Hypot(dx, dy) - r
		if dist <= -0.5 {
			return 1
		}
		if dist >= 0.5 {
			return 0
		}
		return 0.5 - dist
	}

	circleAlpha := func(x, y, cx, cy, r float64) float64 {
		dist := math.Hypot(x-cx, y-cy) - r
		if dist <= -0.5 {
			return 1
		}
		if dist >= 0.5 {
			return 0
		}
		return 0.5 - dist
	}

	segDist := func(px, py, ax, ay, bx, by float64) float64 {
		vx, vy := bx-ax, by-ay
		wx, wy := px-ax, py-ay
		c1 := wx*vx + wy*vy
		if c1 <= 0 {
			return math.Hypot(px-ax, py-ay)
		}
		c2 := vx*vx + vy*vy
		if c2 <= c1 {
			return math.Hypot(px-bx, py-by)
		}
		t := c1 / c2
		return math.Hypot(px-(ax+t*vx), py-(ay+t*vy))
	}

	lineAlpha := func(x, y, ax, ay, bx, by, halfW float64) float64 {
		d := segDist(x, y, ax, ay, bx, by) - halfW
		if d <= -0.5 {
			return 1
		}
		if d >= 0.5 {
			return 0
		}
		return 0.5 - d
	}

	blend := func(dst color.NRGBA, r, g, b, a float64) color.NRGBA {
		if a <= 0 {
			return dst
		}
		da := float64(dst.A) / 255.0
		outA := a + da*(1-a)
		if outA <= 0 {
			return color.NRGBA{}
		}
		dr, dg, db := float64(dst.R), float64(dst.G), float64(dst.B)
		or := (r*a + dr*da*(1-a)) / outA
		og := (g*a + dg*da*(1-a)) / outA
		ob := (b*a + db*da*(1-a)) / outA
		return color.NRGBA{
			R: uint8(math.Max(0, math.Min(255, or))),
			G: uint8(math.Max(0, math.Min(255, og))),
			B: uint8(math.Max(0, math.Min(255, ob))),
			A: uint8(math.Max(0, math.Min(255, outA*255))),
		}
	}

	sw := math.Max(1.2, s*0.026)

	for iy := 0; iy < size; iy++ {
		for ix := 0; ix < size; ix++ {
			x, y := float64(ix)+0.5, float64(iy)+0.5
			bgA := roundedRectAlpha(x, y, margin, margin, s-margin, s-margin, radius)
			if bgA <= 0 {
				continue
			}

			// Gradiente azul zafiro formal (#0A84FF -> #0047B3 -> #0A1E47)
			t := (x + y) / (2.0 * s)
			r := 10*(1-t) + 10*t
			g := 132*(1-t) + 34*t
			b := 255*(1-t) + 92*t

			px := color.NRGBA{R: uint8(r), G: uint8(g), B: uint8(b), A: uint8(bgA * 255)}

			// Brillo Liquid Glass superior
			if y < s*0.52 {
				gt := 1.0 - (y-margin)/(s*0.48)
				if gt > 0 {
					px = blend(px, 255, 255, 255, gt*0.26*bgA)
				}
			}

			// Borde especular fino
			innerA := roundedRectAlpha(x, y, margin+math.Max(1, s*0.015), margin+math.Max(1, s*0.015), s-margin-math.Max(1, s*0.015), s-margin-math.Max(1, s*0.015), radius*0.92)
			borderA := math.Max(0, bgA-innerA)
			px = blend(px, 255, 255, 255, borderA*0.45)

			// Flecha superior (Izquierda -> Derecha)
			a1 := lineAlpha(x, y, s*0.36, s*0.40, s*0.64, s*0.40, sw)
			a2 := lineAlpha(x, y, s*0.57, s*0.33, s*0.64, s*0.40, sw)
			a3 := lineAlpha(x, y, s*0.57, s*0.47, s*0.64, s*0.40, sw)
			topArrow := math.Max(a1, math.Max(a2, a3))
			px = blend(px, 255, 255, 255, topArrow*0.96)

			// Flecha inferior (Derecha -> Izquierda)
			b1 := lineAlpha(x, y, s*0.64, s*0.60, s*0.36, s*0.60, sw)
			b2 := lineAlpha(x, y, s*0.43, s*0.53, s*0.36, s*0.60, sw)
			b3 := lineAlpha(x, y, s*0.43, s*0.67, s*0.36, s*0.60, sw)
			botArrow := math.Max(b1, math.Max(b2, b3))
			px = blend(px, 186, 230, 253, botArrow*0.96)

			// Nodos Peer izquierdo y derecho
			leftOuter := circleAlpha(x, y, s*0.25, s*0.50, s*0.105)
			leftInner := circleAlpha(x, y, s*0.25, s*0.50, s*0.044)
			px = blend(px, 255, 255, 255, leftOuter)
			px = blend(px, 0, 82, 204, leftInner)

			rightOuter := circleAlpha(x, y, s*0.75, s*0.50, s*0.105)
			rightInner := circleAlpha(x, y, s*0.75, s*0.50, s*0.044)
			px = blend(px, 255, 255, 255, rightOuter)
			px = blend(px, 0, 82, 204, rightInner)

			img.SetNRGBA(ix, iy, px)
		}
	}
	return img
}

func encodeICO(sizes []int) ([]byte, error) {
	pngs := make([][]byte, len(sizes))
	for i, sz := range sizes {
		var buf bytes.Buffer
		if err := png.Encode(&buf, renderP2PIcon(sz)); err != nil {
			return nil, err
		}
		pngs[i] = buf.Bytes()
	}

	out := new(bytes.Buffer)
	// ICONDIR
	_ = binary.Write(out, binary.LittleEndian, uint16(0))
	_ = binary.Write(out, binary.LittleEndian, uint16(1))
	_ = binary.Write(out, binary.LittleEndian, uint16(len(sizes)))

	offset := uint32(6 + 16*len(sizes))
	for i, sz := range sizes {
		dim := byte(sz)
		if sz >= 256 {
			dim = 0
		}
		out.WriteByte(dim)
		out.WriteByte(dim)
		out.WriteByte(0)
		out.WriteByte(0)
		_ = binary.Write(out, binary.LittleEndian, uint16(1))
		_ = binary.Write(out, binary.LittleEndian, uint16(32))
		_ = binary.Write(out, binary.LittleEndian, uint32(len(pngs[i])))
		_ = binary.Write(out, binary.LittleEndian, offset)
		offset += uint32(len(pngs[i]))
	}
	for _, p := range pngs {
		out.Write(p)
	}
	return out.Bytes(), nil
}

func main() {
	ico, err := encodeICO([]int{256, 64, 48, 32, 16})
	if err != nil {
		panic(err)
	}
	outPath := filepath.Join("assets", "p2p.ico")
	_ = os.MkdirAll(filepath.Dir(outPath), 0755)
	if err := os.WriteFile(outPath, ico, 0644); err != nil {
		panic(err)
	}
	// También guardar una copia en cmd/nomadlink/p2p.ico para //go:embed en la bandeja del sistema
	if err := os.WriteFile(filepath.Join("cmd", "nomadlink", "p2p.ico"), ico, 0644); err != nil {
		panic(err)
	}
}
