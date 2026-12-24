package main

import _ "embed"

//go:embed p2p.ico
var trayIconICO []byte

func generateTrayIconICO() []byte {
	return trayIconICO
}
