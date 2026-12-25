# Security

## Report a problem

Please don't open a public issue. Use **Security → Report a vulnerability** on [the repository](https://github.com/walidabualafia/halfcourt/security) to report it privately. Include the version and steps to reproduce, but leave out real cookies and league data.

Fixes go into the latest release. Older versions are not patched.

## Know the risks

- **ESPN cookies work like a password.** Halfcourt stores them unencrypted in a file only your user can read. If they leak, end your ESPN sessions and change your password.
- **The server has no login.** It binds to loopback by default. Reach a remote host through an SSH tunnel, and don't expose the port to a network.
- **Keep the SQLite file and backups private.** They contain player names, team and league identifiers, roster changes, matchup probabilities and outcomes, projections, hypothetical moves, protections and blacklisted players. They do not contain ESPN cookies. Local users and programs with service access can view the league and change protections and the blacklist.
- **The public demo is separate.** It has no access to ESPN or your league.
