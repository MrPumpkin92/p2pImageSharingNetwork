# p2pImageSharingNetwork

This project is a peer-to-peer image sharing network built on top of TCP sockets in Node.js.

It supports:

- Peer discovery and join via bootstrap nodes
- Distributed image lookup using a DHT-style nearest-peer routing strategy
- Forwarded image responses back to the original requester
- A client CLI that requests an image and saves it locally

## How It Works

Each peer runs two servers:

- Peer control socket (join/hello/search/result messages)
- Image request socket (binary request/response packet exchange)

Flow for an image request:

1. Client sends a binary image query to a peer image socket.
2. If the peer has the image locally, it returns it immediately.
3. Otherwise, the peer forwards search requests through known peers.
4. When found, image data is returned to the origin peer and then to the client.
5. Client writes the image file to disk.

## Project Layout

- `Client/`: CLI client and request packet builder
- `Server/`: Main peer server implementation (`KADpeerDB.js`)
- `peer1/`, `peer2/`, `peer3/`, `peer4/`: Example peer folders with sample images and server files
- `assets/downloads/`: Optional location for downloaded output assets

## Prerequisites

- Node.js 18+ (tested with newer Node versions as well)
- npm

Install client dependencies:

```bash
cd Client
npm install
```

## Run the Network

Open separate terminals for each peer.

Start bootstrap peer:

```bash
cd peer1
node Server/KADpeerDB.js -n peer1
```

Join additional peers:

```bash
cd peer2
node Server/KADpeerDB.js -n peer2 -p 127.0.0.1:2011
```

```bash
cd peer3
node Server/KADpeerDB.js -n peer3 -p 127.0.0.1:2011
```

```bash
cd peer4
node Server/KADpeerDB.js -n peer4 -p 127.0.0.1:2011
```

Default peer ports by name:

- `peer1`: peer `2011`, image `4011`
- `peer2`: peer `2013`, image `4013`
- `peer3`: peer `2087`, image `4087`
- `peer4`: peer `2045`, image `4045`

## Request an Image (Client)

From the `Client/` folder:

```bash
node GetImage.js -s 127.0.0.1:4045 -q Cardinal.JPEG -v 11
```

Optional auto-open after download:

```bash
node GetImage.js -s 127.0.0.1:4045 -q Cardinal.JPEG -v 11 --open
```

Arguments:

- `-s`: target peer image socket as `ip:port`
- `-q`: image file name including extension
- `-v`: protocol version (use `11` for current peer server flow)

Output:

- The downloaded image is saved in the current working directory where the client command is run.

## Notes

- Image matching is based on file name and extension.
- Supported extensions in the protocol mapping include: BMP, JPEG/JPG, GIF, PNG, TIFF, RAW.
- If the image is not found in reachable peers, the client receives an empty payload.