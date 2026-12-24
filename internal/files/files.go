package files

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"nomadlink/internal/config"
)

const (
	TrashFolder   = ".papelera"
	HistoryFolder = ".historial"
)

type Entry struct {
	Name        string `json:"name"`
	Path        string `json:"path"`
	IsDir       bool   `json:"isDir"`
	Size        int64  `json:"size"`
	ModTime     int64  `json:"modTime"`
	Ext         string `json:"ext"`
	Editable    bool   `json:"editable"`
	Previewable bool   `json:"previewable"`
}

type ManifestItem struct {
	Path    string `json:"path"`
	IsDir   bool   `json:"isDir"`
	Size    int64  `json:"size"`
	ModTime int64  `json:"modTime"`
}

var editableExts = map[string]bool{
	".txt": true, ".md": true, ".csv": true, ".json": true,
	".xml": true, ".log": true, ".ini": true, ".yaml": true,
	".yml": true, ".env": true, ".html": true, ".css": true,
	".js": true, ".ts": true, ".py": true, ".go": true, ".sql": true,
}

var previewExts = map[string]bool{
	".pdf": true, ".png": true, ".jpg": true, ".jpeg": true,
	".gif": true, ".webp": true, ".svg": true,
}

var systemExcludedDirs = map[string]bool{
	"appdata": true, "windows": true, "program files": true,
	"program files (x86)": true, "programdata": true, "$recycle.bin": true,
	"system volume information": true, "recovery": true, "perflogs": true,
	"msocache": true, "node_modules": true, ".git": true, "intel": true,
}

func IsInternalPath(rel string) bool {
	norm := strings.TrimPrefix(filepath.ToSlash(rel), "/")
	base := filepath.Base(norm)
	lowerBase := strings.ToLower(base)
	if strings.HasPrefix(base, "~$") || strings.HasSuffix(lowerBase, ".tmp") || strings.HasSuffix(lowerBase, ".nomadtmp") ||
		strings.HasPrefix(lowerBase, "ntuser.") || lowerBase == "desktop.ini" || lowerBase == "thumbs.db" || lowerBase == "pagefile.sys" || lowerBase == "hiberfil.sys" {
		return true
	}
	for _, seg := range strings.Split(norm, "/") {
		if systemExcludedDirs[strings.ToLower(seg)] {
			return true
		}
	}
	return norm == TrashFolder || strings.HasPrefix(norm, TrashFolder+"/") ||
		norm == HistoryFolder || strings.HasPrefix(norm, HistoryFolder+"/")
}

// ResolveMulti resuelve una ruta virtual contra 1 o varias carpetas enlazadas.
// Devuelve: (rootDirFísico, rutaRelativaDentroDelRoot, rutaFullFísica, rutaVirtualLimpia, error)
func ResolveMulti(roots []config.SharedFolder, virtualPath string) (string, string, string, string, error) {
	if len(roots) == 0 {
		return "", "", "", "", errors.New("no hay carpetas enlazadas configuradas")
	}
	cleanVirt := strings.TrimPrefix(filepath.ToSlash(filepath.Clean("/"+strings.ReplaceAll(virtualPath, "\\", "/"))), "/")
	if cleanVirt == "." {
		cleanVirt = ""
	}

	if len(roots) == 1 {
		full, cleanRel, err := ResolveSafe(roots[0].Path, cleanVirt)
		return roots[0].Path, cleanRel, full, cleanRel, err
	}

	if cleanVirt == "" {
		return "", "", "", "", nil
	}

	parts := strings.SplitN(cleanVirt, "/", 2)
	rootName := parts[0]
	sub := ""
	if len(parts) > 1 {
		sub = parts[1]
	}

	for _, r := range roots {
		if strings.EqualFold(r.Name, rootName) {
			full, cleanSub, err := ResolveSafe(r.Path, sub)
			if err != nil {
				return "", "", "", "", err
			}
			virt := r.Name
			if cleanSub != "" {
				virt = r.Name + "/" + cleanSub
			}
			return r.Path, cleanSub, full, virt, nil
		}
	}
	return "", "", "", "", errors.New("carpeta enlazada no encontrada: " + rootName)
}

func ListMulti(roots []config.SharedFolder, virtualPath string) ([]Entry, error) {
	if len(roots) == 0 {
		return []Entry{}, nil
	}
	if len(roots) == 1 {
		return ListDir(roots[0].Path, virtualPath)
	}
	cleanVirt := strings.TrimPrefix(filepath.ToSlash(filepath.Clean("/"+strings.ReplaceAll(virtualPath, "\\", "/"))), "/")
	if cleanVirt == "" || cleanVirt == "." {
		res := make([]Entry, 0, len(roots))
		for _, r := range roots {
			mod := time.Now().UnixMilli()
			if info, err := os.Stat(r.Path); err == nil {
				mod = info.ModTime().UnixMilli()
			}
			res = append(res, Entry{
				Name:    r.Name,
				Path:    r.Name,
				IsDir:   true,
				ModTime: mod,
			})
		}
		return res, nil
	}
	rootDir, sub, _, _, err := ResolveMulti(roots, cleanVirt)
	if err != nil {
		return nil, err
	}
	entries, err := ListDir(rootDir, sub)
	if err != nil {
		return nil, err
	}
	rootPrefix := strings.SplitN(cleanVirt, "/", 2)[0]
	for i := range entries {
		entries[i].Path = rootPrefix + "/" + entries[i].Path
	}
	return entries, nil
}

func SearchMulti(roots []config.SharedFolder, query string) ([]Entry, error) {
	if len(roots) == 0 {
		return []Entry{}, nil
	}
	if len(roots) == 1 {
		return Search(roots[0].Path, query)
	}
	all := make([]Entry, 0, 64)
	for _, r := range roots {
		list, err := Search(r.Path, query)
		if err != nil {
			continue
		}
		for _, it := range list {
			it.Path = r.Name + "/" + it.Path
			all = append(all, it)
			if len(all) >= 200 {
				return all, nil
			}
		}
	}
	return all, nil
}

func BuildManifestMulti(roots []config.SharedFolder) ([]ManifestItem, error) {
	if len(roots) == 0 {
		return []ManifestItem{}, nil
	}
	if len(roots) == 1 {
		return BuildManifest(roots[0].Path)
	}
	all := make([]ManifestItem, 0, 256)
	for _, r := range roots {
		all = append(all, ManifestItem{
			Path:    r.Name,
			IsDir:   true,
			ModTime: time.Now().UnixMilli(),
		})
		items, err := BuildManifest(r.Path)
		if err != nil {
			continue
		}
		for _, it := range items {
			it.Path = r.Name + "/" + it.Path
			all = append(all, it)
		}
	}
	return all, nil
}

// ResolveSafe garantiza que la ruta relativa no salga jamás de rootDir.
func ResolveSafe(rootDir, relPath string) (string, string, error) {
	if rootDir == "" {
		return "", "", errors.New("carpeta compartida no configurada")
	}
	absRoot, err := filepath.Abs(rootDir)
	if err != nil {
		return "", "", err
	}
	cleanRel := filepath.Clean("/" + strings.ReplaceAll(relPath, "\\", "/"))
	cleanRel = strings.TrimPrefix(cleanRel, string(filepath.Separator))
	cleanRel = strings.TrimPrefix(cleanRel, "/")

	full := filepath.Join(absRoot, cleanRel)
	absFull, err := filepath.Abs(full)
	if err != nil {
		return "", "", err
	}

	rootPrefix := absRoot
	if !strings.HasSuffix(rootPrefix, string(filepath.Separator)) {
		rootPrefix += string(filepath.Separator)
	}
	if absFull != absRoot && !strings.HasPrefix(strings.ToLower(absFull), strings.ToLower(rootPrefix)) {
		return "", "", errors.New("acceso denegado fuera de la carpeta compartida")
	}
	return absFull, filepath.ToSlash(cleanRel), nil
}

func ListDir(rootDir, relPath string) ([]Entry, error) {
	full, cleanRel, err := ResolveSafe(rootDir, relPath)
	if err != nil {
		return nil, err
	}
	_ = os.MkdirAll(rootDir, 0755)
	items, err := os.ReadDir(full)
	if err != nil {
		return nil, err
	}

	res := make([]Entry, 0, len(items))
	for _, it := range items {
		name := it.Name()
		if cleanRel == "" && (name == TrashFolder || name == HistoryFolder) {
			continue
		}
		if IsInternalPath(name) {
			continue
		}
		info, err := it.Info()
		if err != nil {
			continue
		}
		childRel := name
		if cleanRel != "" {
			childRel = cleanRel + "/" + name
		}
		ext := strings.ToLower(filepath.Ext(name))
		res = append(res, Entry{
			Name:        name,
			Path:        childRel,
			IsDir:       it.IsDir(),
			Size:        info.Size(),
			ModTime:     info.ModTime().UnixMilli(),
			Ext:         ext,
			Editable:    !it.IsDir() && editableExts[ext],
			Previewable: !it.IsDir() && (previewExts[ext] || editableExts[ext]),
		})
	}

	sort.Slice(res, func(i, j int) bool {
		if res[i].IsDir != res[j].IsDir {
			return res[i].IsDir
		}
		return strings.ToLower(res[i].Name) < strings.ToLower(res[j].Name)
	})
	return res, nil
}

func Search(rootDir, query string) ([]Entry, error) {
	q := strings.ToLower(strings.TrimSpace(query))
	if q == "" {
		return []Entry{}, nil
	}
	absRoot, err := filepath.Abs(rootDir)
	if err != nil {
		return nil, err
	}
	res := make([]Entry, 0, 64)
	_ = filepath.WalkDir(absRoot, func(path string, d os.DirEntry, err error) error {
		if err != nil || path == absRoot {
			return nil
		}
		rel, _ := filepath.Rel(absRoot, path)
		relSlash := filepath.ToSlash(rel)
		if IsInternalPath(relSlash) {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if strings.Contains(strings.ToLower(d.Name()), q) {
			info, err := d.Info()
			if err != nil {
				return nil
			}
			ext := strings.ToLower(filepath.Ext(d.Name()))
			res = append(res, Entry{
				Name:        d.Name(),
				Path:        relSlash,
				IsDir:       d.IsDir(),
				Size:        info.Size(),
				ModTime:     info.ModTime().UnixMilli(),
				Ext:         ext,
				Editable:    !d.IsDir() && editableExts[ext],
				Previewable: !d.IsDir() && (previewExts[ext] || editableExts[ext]),
			})
			if len(res) >= 200 {
				return filepath.SkipAll
			}
		}
		return nil
	})
	return res, nil
}

// SaveStream escribe un archivo grande por streaming directo a disco (sin cargarlo en RAM).
// Si modTimeMs > 0, preserva la fecha exacta de modificación (útil para sincronización bidireccional).
func SaveStream(rootDir, relDir, filename string, r io.Reader, modTimeMs int64) (string, int64, error) {
	safeName := filepath.Base(strings.ReplaceAll(filename, "\\", "/"))
	if safeName == "" || safeName == "." || safeName == ".." {
		return "", 0, errors.New("nombre de archivo inválido")
	}
	targetRel := safeName
	if relDir != "" {
		targetRel = strings.TrimSuffix(relDir, "/") + "/" + safeName
	}
	full, cleanRel, err := ResolveSafe(rootDir, targetRel)
	if err != nil {
		return "", 0, err
	}
	if err := os.MkdirAll(filepath.Dir(full), 0755); err != nil {
		return "", 0, err
	}

	// Si ya existe, guardar versión previa en .historial
	if info, err := os.Stat(full); err == nil && !info.IsDir() {
		_ = backupToHistory(rootDir, full, cleanRel)
	}

	tmpPath := full + ".nomadtmp"
	f, err := os.Create(tmpPath)
	if err != nil {
		return "", 0, err
	}
	n, copyErr := io.Copy(f, r)
	closeErr := f.Close()
	if copyErr != nil {
		_ = os.Remove(tmpPath)
		return "", 0, copyErr
	}
	if closeErr != nil {
		_ = os.Remove(tmpPath)
		return "", 0, closeErr
	}
	if err := os.Rename(tmpPath, full); err != nil {
		_ = os.Remove(tmpPath)
		return "", 0, err
	}
	if modTimeMs > 0 {
		t := time.UnixMilli(modTimeMs)
		_ = os.Chtimes(full, t, t)
	}
	return cleanRel, n, nil
}

func ReadText(rootDir, relPath string, maxBytes int64) (string, error) {
	full, _, err := ResolveSafe(rootDir, relPath)
	if err != nil {
		return "", err
	}
	info, err := os.Stat(full)
	if err != nil {
		return "", err
	}
	if info.IsDir() {
		return "", errors.New("es una carpeta")
	}
	if info.Size() > maxBytes {
		return "", fmt.Errorf("archivo demasiado grande para editar en texto (máx %d MB)", maxBytes/(1024*1024))
	}
	b, err := os.ReadFile(full)
	if err != nil {
		return "", err
	}
	return string(b), nil
}

func WriteText(rootDir, relPath, content string) error {
	full, cleanRel, err := ResolveSafe(rootDir, relPath)
	if err != nil {
		return err
	}
	if info, err := os.Stat(full); err == nil && !info.IsDir() {
		_ = backupToHistory(rootDir, full, cleanRel)
	}
	if err := os.MkdirAll(filepath.Dir(full), 0755); err != nil {
		return err
	}
	return os.WriteFile(full, []byte(content), 0644)
}

func MoveToTrash(rootDir, relPath string) error {
	full, cleanRel, err := ResolveSafe(rootDir, relPath)
	if err != nil {
		return err
	}
	if cleanRel == "" {
		return errors.New("no se puede eliminar la carpeta raíz")
	}
	stamp := time.Now().Format("20060102-150405")
	trashDest := filepath.Join(rootDir, TrashFolder, stamp+"_"+filepath.Base(full))
	if err := os.MkdirAll(filepath.Dir(trashDest), 0755); err != nil {
		return err
	}
	return os.Rename(full, trashDest)
}

func RenamePath(rootDir, oldRel, newName string) (string, error) {
	oldFull, oldClean, err := ResolveSafe(rootDir, oldRel)
	if err != nil {
		return "", err
	}
	if oldClean == "" {
		return "", errors.New("no se puede renombrar la raíz")
	}
	safeNew := filepath.Base(strings.ReplaceAll(newName, "\\", "/"))
	if safeNew == "" || safeNew == "." || safeNew == ".." {
		return "", errors.New("nombre inválido")
	}
	parentRel := filepath.ToSlash(filepath.Dir(oldClean))
	if parentRel == "." {
		parentRel = ""
	}
	newRel := safeNew
	if parentRel != "" {
		newRel = parentRel + "/" + safeNew
	}
	newFull, newClean, err := ResolveSafe(rootDir, newRel)
	if err != nil {
		return "", err
	}
	if err := os.Rename(oldFull, newFull); err != nil {
		return "", err
	}
	return newClean, nil
}

func backupToHistory(rootDir, fullPath, relPath string) error {
	info, err := os.Stat(fullPath)
	if err != nil || info.IsDir() || info.Size() > 50*1024*1024 {
		// No duplicar archivos mayores a 50MB en .historial para cuidar los 480GB
		return nil
	}
	stamp := time.Now().Format("20060102-150405")
	dest := filepath.Join(rootDir, HistoryFolder, filepath.Dir(relPath), stamp+"_"+filepath.Base(relPath))
	if err := os.MkdirAll(filepath.Dir(dest), 0755); err != nil {
		return err
	}
	src, err := os.Open(fullPath)
	if err != nil {
		return err
	}
	defer src.Close()
	dst, err := os.Create(dest)
	if err != nil {
		return err
	}
	defer dst.Close()
	_, err = io.Copy(dst, src)
	return err
}

func BuildManifest(rootDir string) ([]ManifestItem, error) {
	absRoot, err := filepath.Abs(rootDir)
	if err != nil {
		return nil, err
	}
	_ = os.MkdirAll(absRoot, 0755)
	items := make([]ManifestItem, 0, 256)
	err = filepath.WalkDir(absRoot, func(path string, d os.DirEntry, err error) error {
		if err != nil || path == absRoot {
			return nil
		}
		rel, err := filepath.Rel(absRoot, path)
		if err != nil {
			return nil
		}
		relSlash := filepath.ToSlash(rel)
		if IsInternalPath(relSlash) || strings.HasSuffix(relSlash, ".nomadtmp") {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		items = append(items, ManifestItem{
			Path:    relSlash,
			IsDir:   d.IsDir(),
			Size:    info.Size(),
			ModTime: info.ModTime().UnixMilli(),
		})
		return nil
	})
	return items, err
}

func FileSHA256(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}
