package node

import (
	"context"
	"time"

	"aerie/internal/alert"
	"aerie/internal/config"
	"aerie/internal/redact"
)

// Alerts returns who is emailed, and how.
func (n *Node) Alerts() config.AlertConfig {
	n.alertMu.Lock()
	defer n.alertMu.Unlock()
	return n.alerts
}

// alertsFor fills in the stored password of a, and checks it. The password is
// only kept for the server and user it was entered for.
func (n *Node) alertsFor(a config.AlertConfig) (config.AlertConfig, error) {
	was := n.Alerts()
	switch {
	case a.Username == "":
		a.Password = ""
	case a.Password != "" || was.Password == "":
	case !a.SameLogin(was):
		return a, bad("Enter the mail password again: the server or user has changed.")
	default:
		a.Password = was.Password
	}
	if err := a.Validate(); err != nil {
		return a, bad("%v", err)
	}
	return a, nil
}

// SetAlerts changes who is emailed. An empty address switches alerts off.
func (n *Node) SetAlerts(a config.AlertConfig) error {
	n.saveMu.Lock()
	defer n.saveMu.Unlock()
	a, err := n.alertsFor(a)
	if err != nil {
		return err
	}
	n.alertMu.Lock()
	n.alerts = a
	n.alertMu.Unlock()
	s := n.saved
	kept := a
	// Like the storage secrets: one that the configuration file has is not
	// copied, so that renewing it there still works.
	if base := n.cfg.FileAlerts; kept.Password == base.Password && kept.SameLogin(base) {
		kept.Password = ""
	}
	s.Alerts = &kept
	return n.save(s)
}

// TestAlerts sends a test email with these settings, without saving them.
func (n *Node) TestAlerts(ctx context.Context, a config.AlertConfig) error {
	a, err := n.alertsFor(a)
	if err != nil {
		return err
	}
	if !a.Enabled() {
		return bad("Enter the admin email address first.")
	}
	if err := alert.Send(ctx, a, "Aerie on "+n.cfg.Node.ID+": test email", "Alerts from this node will arrive here.\n"); err != nil {
		return bad("The email could not be sent: %s", redact.String(err.Error()))
	}
	return nil
}

// watchAlerts emails the administrator about failing uploads and lost video.
func (n *Node) watchAlerts(ctx context.Context) {
	w := alert.Watcher{Node: n.cfg.Node.ID}
	t := time.NewTicker(30 * time.Second)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-t.C:
			n.checkAlerts(ctx, &w, now)
		}
	}
}

func (n *Node) checkAlerts(ctx context.Context, w *alert.Watcher, now time.Time) {
	a := n.Alerts().WithDefaults()
	if !a.Enabled() {
		return
	}
	st := n.up.Stats()
	m := w.Next(now, a.After.D(), alert.State{FailingSince: n.up.FailingSince(), LastUpload: st.LastUpload,
		LastError: st.LastError, Lost: n.store.Stats().EvictedPending})
	if m == nil {
		return
	}
	if err := alert.Send(ctx, a, m.Subject, m.Body); err != nil {
		n.log.Warn("alert email could not be sent", "err", redact.String(err.Error()))
		return
	}
	m.Sent()
	n.log.Info("alert email sent", "subject", m.Subject)
}
