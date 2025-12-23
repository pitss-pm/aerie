// Package placement decides which node streams which camera.
//
// There is no leader: every node runs Assign on its own view of the mesh,
// and because Assign is a pure function of (cameras, nodes), nodes that see
// the same members reach the same answer without talking about it.
//
// The algorithm is weighted rendezvous hashing with bounded load:
//
//   - every (camera, node) pair gets a pseudo-random score from a hash,
//     scaled by the node's weight, so a camera prefers the same node for as
//     long as that node is alive;
//   - each node may hold at most (1+Slack) times its fair share of the total
//     camera cost, so no node is overloaded when hashes are unlucky.
//
// When a node dies only its cameras move (plus the few that the new bounds
// shift); when a node joins it takes roughly its fair share.
package placement

import (
	"hash/fnv"
	"math"
	"sort"
)

// Slack is how far above its fair share a node may go.
const Slack = 0.25

// Camera is what placement needs to know about a camera.
type Camera struct {
	Name string
	// Cost is the relative load (default 1).
	Cost float64
	// Labels the node must have.
	Labels []string
	// NeedsFFmpeg is set for cameras that use the ffmpeg source.
	NeedsFFmpeg bool
}

// Node is what placement needs to know about a node.
type Node struct {
	ID         string
	Weight     float64
	Labels     []string
	MaxCameras int
	HasFFmpeg  bool
	// Draining nodes (e.g. low battery) only get cameras nobody else can take.
	Draining bool
}

// Assign maps camera name to node ID. Cameras that no node can take are
// left out.
func Assign(cameras []Camera, nodes []Node) map[string]string {
	out := make(map[string]string, len(cameras))
	if len(nodes) == 0 {
		return out
	}
	nodes = append([]Node(nil), nodes...)
	sort.Slice(nodes, func(i, j int) bool { return nodes[i].ID < nodes[j].ID })
	cams := append([]Camera(nil), cameras...)
	for i := range cams {
		if cams[i].Cost <= 0 {
			cams[i].Cost = 1
		}
	}
	// Heaviest first so big cameras find room; then by name for determinism.
	sort.Slice(cams, func(i, j int) bool {
		if cams[i].Cost != cams[j].Cost {
			return cams[i].Cost > cams[j].Cost
		}
		return cams[i].Name < cams[j].Name
	})

	var totalCost, totalWeight, maxCost float64
	for _, c := range cams {
		totalCost += c.Cost
		maxCost = math.Max(maxCost, c.Cost)
	}
	active := 0
	for _, n := range nodes {
		if !n.Draining {
			totalWeight += weight(n)
			active++
		}
	}
	capOf := func(n Node) float64 {
		if n.Draining || totalWeight == 0 {
			return math.Inf(1)
		}
		c := (1 + Slack) * totalCost * weight(n) / totalWeight
		return math.Max(c, maxCost)
	}

	load := make(map[string]float64, len(nodes))
	count := make(map[string]int, len(nodes))
	for _, cam := range cams {
		type cand struct {
			n     Node
			score float64
		}
		var cands []cand
		for _, n := range nodes {
			if !eligible(cam, n) || (n.MaxCameras > 0 && count[n.ID] >= n.MaxCameras) {
				continue
			}
			cands = append(cands, cand{n, score(cam.Name, n)})
		}
		if len(cands) == 0 {
			continue
		}
		// Prefer nodes that are not draining, then by score.
		sort.Slice(cands, func(i, j int) bool {
			if cands[i].n.Draining != cands[j].n.Draining {
				return !cands[i].n.Draining
			}
			if cands[i].score != cands[j].score {
				return cands[i].score > cands[j].score
			}
			return cands[i].n.ID < cands[j].n.ID
		})
		chosen := ""
		for _, c := range cands {
			if c.n.Draining && active > 0 && chosen == "" {
				break
			}
			if load[c.n.ID]+cam.Cost <= capOf(c.n)+1e-9 {
				chosen = c.n.ID
				break
			}
		}
		if chosen == "" {
			// Everyone is at their bound: take the least loaded relative to
			// weight among the non-draining candidates if any.
			best := math.Inf(1)
			for _, c := range cands {
				if c.n.Draining && !cands[0].n.Draining {
					continue
				}
				r := (load[c.n.ID] + cam.Cost) / weight(c.n)
				if r < best {
					best, chosen = r, c.n.ID
				}
			}
		}
		out[cam.Name] = chosen
		load[chosen] += cam.Cost
		count[chosen]++
	}
	return out
}

func weight(n Node) float64 {
	if n.Weight <= 0 {
		return 1
	}
	return n.Weight
}

func eligible(c Camera, n Node) bool {
	if c.NeedsFFmpeg && !n.HasFFmpeg {
		return false
	}
	for _, l := range c.Labels {
		found := false
		for _, nl := range n.Labels {
			if nl == l {
				found = true
				break
			}
		}
		if !found {
			return false
		}
	}
	return true
}

// score is the weighted rendezvous score: -w / ln(u), u uniform in (0,1).
func score(camera string, n Node) float64 {
	h := fnv.New64a()
	h.Write([]byte(camera))
	h.Write([]byte{0})
	h.Write([]byte(n.ID))
	x := h.Sum64()
	// splitmix64 finaliser for better bit diffusion.
	x ^= x >> 30
	x *= 0xbf58476d1ce4e5b9
	x ^= x >> 27
	x *= 0x94d049bb133111eb
	x ^= x >> 31
	u := (float64(x>>11) + 0.5) / float64(1<<53)
	return -weight(n) / math.Log(u)
}
