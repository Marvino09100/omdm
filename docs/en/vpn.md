# VPN for devices (WireGuard)

OpenMDM can run a WireGuard server for its tablets. The server manages keys and addresses; tablets set up the tunnel
**automatically** and keep it **always on**. Optionally the device API is only reachable through the VPN.

```
 Tablet (agent 2.0+)                               OpenMDM server
 ┌──────────────────┐  1. public key over HTTPS    ┌────────────────────────────┐
 │ key pair is      │ ───────────────────────────▶ │ assigns 10.66.0.x + PSK,   │
 │ generated here   │ ◀── address, server key ──── │ adds peer (wg syncconf)    │
 │                  │                              │                            │
 │ WireGuard tunnel │ ══ 2. UDP 51820, always on ═▶│ mdm0 10.66.0.1             │
 │ (always-on VPN)  │ ══ MDM traffic to           ═▶ http://10.66.0.1:8080      │
 └──────────────────┘                              └────────────────────────────┘
```

## Properties

- **Split tunnel** – only traffic to OpenMDM (and to additional internal networks you list) uses the VPN.
  The rest of the tablet's traffic is unaffected.
- **Keys stay on the device** – each tablet generates its own key pair; only the public key is sent.
  Each peer additionally gets a pre-shared key.
- **Always-on** – as device owner the agent registers itself as Android's *always-on VPN* (without lockdown).
  Android starts the tunnel after every reboot; users can't switch it off.
- **Live updates** – peers are applied to the running interface with `wg syncconf`, without dropping other tunnels.
  Deleting a device removes its peer immediately.
- **Fallback** – if the server can't be reached through the tunnel, the agent uses the public address for 5 minutes.
- **Status** – the server reads the latest handshake per device every minute (`wg show`). The device page shows the
  VPN address and whether the device is connected.

## Setup

1. **Enable the VPN** in *Einstellungen → VPN für Geräte* (Settings → VPN for devices). Check:
   - public host name (defaults to `DOMAIN`),
   - UDP port (default 51820),
   - VPN network (default `10.66.0.0/24`, the server uses the first address),
   - optional additional internal networks routed through the tunnel.

   The server now writes `DATA_DIR/wireguard/mdm0.conf`.

2. **Create the WireGuard interface** on the server once:
   - **Linux:** `sudo bash ./deploy/linux/install.sh --wireguard` – installs `wireguard-tools`, links the config to
     `/etc/wireguard/mdm0.conf` and enables `wg-quick@mdm0`.
   - **Windows:** install [WireGuard for Windows](https://www.wireguard.com/install/), then run
     `deploy\windows\setup-wireguard.ps1` as administrator. It installs the tunnel service and a firewall rule that
     lets VPN clients reach the internal port.

3. **Forward UDP 51820** on your router/firewall to the server.

4. Done. All tablets with agent 2.0 or newer receive the configuration immediately over their live connection and
   bring up the tunnel. The VPN card shows how many devices are set up and connected.

## Device API only via VPN

Enable *Geräte-API nur noch über das VPN* to make status, commands, policies, remote control and the live connection
reachable **only** through the tunnel. Still public:

- enrollment (`/api/device/enroll`),
- VPN setup (`/api/device/vpn`),
- app and agent downloads.

The interface warns when devices without VPN access still exist. Update all tablets to agent 2.0+ before enabling it.

## Resetting a device's VPN access

On the device page, *VPN → Zurücksetzen* (Reset) invalidates the device's key. The device receives a command,
generates a new key and registers again (it must reach the public address for that).

## Using a separate WireGuard server

Set `WG_MANAGE=0`. OpenMDM then only writes `DATA_DIR/wireguard/mdm0.conf` (full configuration) and
`mdm0.peers.conf` (peers only, suitable for `wg syncconf`) – apply them to your WireGuard server yourself.
The server configuration can also be downloaded in the VPN card (it contains the server's private key).

## Limits

- Agents before 2.0 don't support the VPN.
- The always-on VPN occupies the tablet's VPN slot; a second VPN app can't run at the same time.
- Traffic inside the tunnel uses plain HTTP to `10.66.0.1:PORT`; WireGuard provides the encryption.
