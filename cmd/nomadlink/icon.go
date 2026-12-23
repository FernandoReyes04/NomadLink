package main

import (
	"bytes"
	"encoding/binary"
)

// generateTrayIconICO genera en memoria un archivo .ico válido de 16x16 (indigo con centro blanco)
// para que Windows muestre siempre un ícono limpio en la bandeja del sistema sin archivos externos.
func generateTrayIconICO() []byte {
	const w, h = 16, 16
	pixelBytes := w * h * 4
	andMaskBytes := h * 4 // 16 bits por fila alineado a 32 bits (4 bytes)
	bmpSize := 40 + pixelBytes + andMaskBytes

	buf := new(bytes.Buffer)
	// ICONDIR
	_ = binary.Write(buf, binary.LittleEndian, uint16(0)) // reserved
	_ = binary.Write(buf, binary.LittleEndian, uint16(1)) // type = ICO
	_ = binary.Write(buf, binary.LittleEndian, uint16(1)) // count = 1

	// ICONDIRENTRY
	buf.WriteByte(byte(w))
	buf.WriteByte(byte(h))
	buf.WriteByte(0)
	buf.WriteByte(0)
	_ = binary.Write(buf, binary.LittleEndian, uint16(1))
	_ = binary.Write(buf, binary.LittleEndian, uint16(32))
	_ = binary.Write(buf, binary.LittleEndian, uint32(bmpSize))
	_ = binary.Write(buf, binary.LittleEndian, uint32(22))

	// BITMAPINFOHEADER
	_ = binary.Write(buf, binary.LittleEndian, uint32(40))
	_ = binary.Write(buf, binary.LittleEndian, int32(w))
	_ = binary.Write(buf, binary.LittleEndian, int32(h*2))
	_ = binary.Write(buf, binary.LittleEndian, uint16(1))
	_ = binary.Write(buf, binary.LittleEndian, uint16(32))
	_ = binary.Write(buf, binary.LittleEndian, uint32(0))
	_ = binary.Write(buf, binary.LittleEndian, uint32(pixelBytes))
	_ = binary.Write(buf, binary.LittleEndian, int32(0))
	_ = binary.Write(buf, binary.LittleEndian, int32(0))
	_ = binary.Write(buf, binary.LittleEndian, uint32(0))
	_ = binary.Write(buf, binary.LittleEndian, uint32(0))

	// Pixeles BGRA (de abajo hacia arriba)
	for y := h - 1; y >= 0; y-- {
		for x := 0; x < w; x++ {
			dx := x - 7
			dy := y - 7
			dist2 := dx*dx + dy*dy
			if dist2 <= 49 {
				// Centro brillante tipo "nodo conectado"
				if dist2 <= 9 {
					buf.Write([]byte{0xF8, 0xFA, 0xFC, 0xFF})
				} else {
					// Indigo vibrante (BGRA)
					buf.Write([]byte{0xF1, 0x66, 0x63, 0xFF})
				}
			} else {
				buf.Write([]byte{0, 0, 0, 0})
			}
		}
	}

	// AND mask vacía
	buf.Write(make([]byte, andMaskBytes))
	return buf.Bytes()
}
