const net = require("net");
const fs = require("fs");
const path = require("path");
const singleton = require("./Singleton");
const MTPResponse = require("./ITPResponse");

const IMAGE_EXT_TO_TYPE = {
  BMP: 1,
  JPEG: 2,
  JPG: 2,
  GIF: 3,
  PNG: 4,
  TIFF: 5,
  RAW: 15,
};

const TYPE_TO_IMAGE_EXT = {
  1: "BMP",
  2: "JPEG",
  3: "GIF",
  4: "PNG",
  5: "TIFF",
  15: "RAW",
};

const PEER_PORT_BY_NAME = {
  peer1: 2011,
  peer2: 2013,
  peer3: 2087,
  peer4: 2045,
};

const IMAGE_PORT_BY_NAME = {
  peer1: 4011,
  peer2: 4013,
  peer3: 4087,
  peer4: 4045,
};

const HOST = "127.0.0.1";
const DHT_SIZE = 32;

singleton.init();

const args = parseArgs(process.argv.slice(2));
if (!args.name) {
  console.error("Usage: node KADpeerDB -n <peerName> [-p <peerIP>:<port>]");
  process.exit(1);
}

const peerPort = PEER_PORT_BY_NAME[args.name] || randomPort(2000, 2999);
const imagePort = IMAGE_PORT_BY_NAME[args.name] || randomPort(3001, 4999);
const self = {
  name: args.name,
  ip: HOST,
  peerPort,
  imagePort,
  id: singleton.getPeerID(HOST, peerPort),
};

const dht = new Array(DHT_SIZE).fill(null);
const pendingClientRequests = new Map();

const localImages = scanLocalImages(process.cwd());

console.log(`This peer address is ${self.ip}:${self.peerPort} located at ${self.name} [${self.id}]`);
console.log(`Image socket is listening on ${self.ip}:${self.imagePort}`);
printLocalKeys();

const peerServer = net.createServer((sock) => {
  const chunks = [];
  sock.on("error", () => {});
  sock.on("data", (chunk) => chunks.push(chunk));
  sock.on("end", async () => {
    if (chunks.length === 0) {
      sock.end();
      return;
    }

    let message;
    try {
      message = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch (_err) {
      sock.end();
      return;
    }

    if (message.type === "JOIN") {
      handleJoin(message, sock);
      return;
    }

    if (message.type === "HELLO") {
      handleHello(message);
      sock.end();
      return;
    }

    if (message.type === "SEARCH") {
      await handleSearch(message);
      sock.end();
      return;
    }

    if (message.type === "IMAGE_RESULT") {
      console.log(`Received IMAGE_RESULT for request ${message.requestId}`);
      handleImageResult(message);
      sock.end();
      return;
    }

    sock.end();
  });
});

peerServer.listen(self.peerPort, HOST, () => {
  if (args.bootstrap) {
    joinNetwork(args.bootstrap).catch((err) => {
      console.error("Join failed:", err.message);
    });
  }
});

const imageServer = net.createServer((sock) => {
  const chunks = [];
  let handled = false;

  sock.on("error", () => {});
  sock.on("data", (chunk) => {
    if (handled) return;

    chunks.push(chunk);
    const request = Buffer.concat(chunks);
    if (request.length < 12) return;

    const nameSize = parseBitPacket(request, 68, 28);
    const fullSize = 12 + nameSize;
    if (request.length < fullSize) return;

    handled = true;

    const version = parseBitPacket(request, 0, 4);
    const imageType = parseBitPacket(request, 64, 4);
    const imageName = bytesToString(request.slice(12, fullSize));
    const ext = TYPE_TO_IMAGE_EXT[imageType] || "JPEG";

    if (version !== 11) {
      console.log("Unsupported client version", version);
      sendImageResponse(sock, 11, 2, Buffer.alloc(0));
      return;
    }

    const key = `${imageName}.${ext}`.toLowerCase();
    if (localImages.byFileName[key]) {
      const imageData = fs.readFileSync(localImages.byFileName[key].path);
      console.log(`Serving local image ${imageName}.${ext}`);
      sendImageResponse(sock, 11, 0, imageData);
      return;
    }

    const requestId = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
    pendingClientRequests.set(requestId, { sock });

    startSearch(requestId, imageName, ext).catch((err) => {
      console.error("Search error:", err.message);
      if (pendingClientRequests.has(requestId)) {
        const pending = pendingClientRequests.get(requestId);
        pendingClientRequests.delete(requestId);
        sendImageResponse(pending.sock, 11, 2, Buffer.alloc(0));
      }
    });
  });
});

imageServer.listen(self.imagePort, HOST);

function parseArgs(argv) {
  const out = { name: null, bootstrap: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "-n" && i + 1 < argv.length) {
      out.name = argv[++i];
    } else if (argv[i] === "-p" && i + 1 < argv.length) {
      const [ip, portStr] = argv[++i].split(":");
      out.bootstrap = { ip, peerPort: Number(portStr) };
    }
  }
  return out;
}

function scanLocalImages(dirPath) {
  const byFileName = {};
  const byKeyId = {};

  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const fullPath = path.join(dirPath, entry.name);
    const ext = path.extname(entry.name).replace(".", "").toUpperCase();
    if (!IMAGE_EXT_TO_TYPE[ext]) continue;

    const imageName = path.basename(entry.name, path.extname(entry.name));
    const keyId = singleton.getKeyID(imageName);
    const imageRecord = {
      name: imageName,
      ext,
      keyId,
      path: fullPath,
    };

    const canonicalExt = ext === "JPG" ? "JPEG" : ext;
    byFileName[`${imageName}.${canonicalExt}`.toLowerCase()] = imageRecord;
    if (canonicalExt === "JPEG") {
      byFileName[`${imageName}.jpg`.toLowerCase()] = imageRecord;
    }
    byKeyId[keyId] = imageRecord;
  }

  return { byFileName, byKeyId };
}

function printLocalKeys() {
  const values = Object.values(localImages.byFileName);
  if (values.length === 0) {
    console.log("Local keys list: []");
    return;
  }
  console.log("Local keys list:");
  values.forEach((img) => {
    console.log(`  [${img.keyId}] ${img.name}.${img.ext}`);
  });
}

async function joinNetwork(bootstrap) {
  console.log(`Connecting to ${bootstrap.ip}:${bootstrap.peerPort} to join the network`);
  const response = await sendPeerMessage(
    { ip: bootstrap.ip, peerPort: bootstrap.peerPort },
    {
      type: "JOIN",
      sender: self,
    },
    true,
  );

  if (!response || response.type !== "WELCOME") {
    throw new Error("No welcome message received.");
  }

  console.log(`Received Welcome Message from ${response.sender.name} ${response.sender.id}`);
  pushBucket(response.sender);
  refreshBuckets(response.peers || []);
  printDHT();

  await sendHello();
}

function handleJoin(message, sock) {
  const sender = message.sender;
  if (!sender || !sender.id) {
    sock.end();
    return;
  }

  console.log(`Connected from peer ${sender.ip}:${sender.peerPort}`);

  const welcome = {
    type: "WELCOME",
    sender: self,
    peers: getKnownPeers(),
  };

  sock.write(JSON.stringify(welcome));
  sock.end();

  pushBucket(sender);
  printDHT();
}

function handleHello(message) {
  const sender = message.sender;
  if (!sender || !sender.id) return;

  console.log(`Received Hello Message from ${sender.name} ${sender.id}`);
  pushBucket(sender);
  refreshBuckets(message.peers || []);
  printDHT();
}

async function sendHello() {
  const peers = getKnownPeers();
  for (const peer of peers) {
    if (peer.id === self.id) continue;
    await sendPeerMessage(peer, {
      type: "HELLO",
      sender: self,
      peers: getKnownPeers(),
    });
  }
  console.log("Hello packet has been sent.");
}

async function startSearch(requestId, imageName, ext) {
  const keyId = singleton.getKeyID(imageName);
  const closest = getClosestPeerToID(keyId, new Set([self.id]));

  if (!closest) {
    console.log(`Search failed, no known peers for ${imageName}.${ext}`);
    const pending = pendingClientRequests.get(requestId);
    if (pending) {
      pendingClientRequests.delete(requestId);
      sendImageResponse(pending.sock, 11, 2, Buffer.alloc(0));
    }
    return;
  }

  console.log(`Forwarding search for ${imageName}.${ext} to ${closest.name || closest.id}`);

  await sendPeerMessage(closest, {
    type: "SEARCH",
    sender: self,
    origin: self,
    requestId,
    imageName,
    imageType: ext,
    keyId,
    visited: [self.id],
  });
}

async function handleSearch(message) {
  const imageKey = `${message.imageName}.${message.imageType}`.toLowerCase();
  const requested = localImages.byFileName[imageKey];

  if (requested) {
    console.log(`Image found locally: ${requested.name}.${requested.ext}`);
    const imageData = fs.readFileSync(requested.path);
    await sendPeerMessage(message.origin, {
      type: "IMAGE_RESULT",
      sender: self,
      requestId: message.requestId,
      found: true,
      imageName: requested.name,
      imageType: requested.ext,
      imageData: imageData.toString("base64"),
    });
    return;
  }

  const visited = new Set(message.visited || []);
  visited.add(self.id);
  const closest = getClosestPeerToID(message.keyId, visited);

  if (!closest) {
    console.log(`Image ${message.imageName}.${message.imageType} not found in reachable peers.`);
    await sendPeerMessage(message.origin, {
      type: "IMAGE_RESULT",
      sender: self,
      requestId: message.requestId,
      found: false,
    });
    return;
  }

  const forwarded = {
    ...message,
    sender: self,
    visited: Array.from(visited),
  };

  console.log(`Forwarding search to ${closest.name || closest.id}`);
  await sendPeerMessage(closest, forwarded);
}

function handleImageResult(message) {
  const pending = pendingClientRequests.get(message.requestId);
  if (!pending) {
    console.log(`No pending client request found for ${message.requestId}`);
    return;
  }

  pendingClientRequests.delete(message.requestId);

  if (!message.found || !message.imageData) {
    console.log(`Search completed but image not found for ${message.requestId}`);
    sendImageResponse(pending.sock, 11, 2, Buffer.alloc(0));
    return;
  }

  console.log(`Forwarding image payload to client for ${message.requestId}`);
  const payload = Buffer.from(message.imageData, "base64");
  sendImageResponse(pending.sock, 11, 5, payload);
}

function sendImageResponse(sock, version, responseType, payload) {
  MTPResponse.init(
    version,
    responseType,
    singleton.getSequenceNumber() % 16777216,
    1,
    payload,
  );
  sock.write(MTPResponse.getBytePacket());
  sock.end();
}

function refreshBuckets(peers) {
  console.log("Refresh k-Bucket operation is performed");
  for (const peer of peers) {
    pushBucket(peer);
  }
}

function pushBucket(peer) {
  if (!peer || !peer.id || peer.id === self.id) return;

  const prefix = commonPrefixLength(self.id, peer.id);
  const bucketIndex = Math.min(prefix, DHT_SIZE - 1);
  const current = dht[bucketIndex];

  if (!current) {
    dht[bucketIndex] = normalizePeer(peer);
    console.log(`Bucket P${bucketIndex} has no value, adding ${peer.id}`);
    return;
  }

  if (current.id === peer.id) return;

  console.log(`Bucket P${bucketIndex} is full, checking if we need to change the stored value`);

  const currentDistance = xorDistance(self.id, current.id);
  const newDistance = xorDistance(self.id, peer.id);

  if (newDistance < currentDistance) {
    console.log(`${peer.id} is closer than our current stored value ${current.id}, therefore we will update.`);
    dht[bucketIndex] = normalizePeer(peer);
  } else {
    console.log("Current value is closest, no update needed");
  }
}

function printDHT() {
  console.log("My DHT:");
  dht.forEach((peer, idx) => {
    if (peer) {
      console.log(`[ P${idx}, ${peer.ip}:${peer.peerPort}, ${peer.id}]`);
    }
  });
}

function getKnownPeers() {
  return dht.filter(Boolean);
}

function getClosestPeerToID(targetID, excluded) {
  let best = null;
  let bestDistance = null;

  for (const peer of getKnownPeers()) {
    if (excluded && excluded.has(peer.id)) continue;
    const dist = xorDistance(targetID, peer.id);
    if (bestDistance === null || dist < bestDistance) {
      best = peer;
      bestDistance = dist;
    }
  }

  return best;
}

function normalizePeer(peer) {
  return {
    name: peer.name || "unknown",
    ip: peer.ip,
    peerPort: Number(peer.peerPort),
    imagePort: Number(peer.imagePort || 0),
    id: peer.id,
  };
}

function xorDistance(hexA, hexB) {
  return BigInt(`0x${hexA}`) ^ BigInt(`0x${hexB}`);
}

function commonPrefixLength(hexA, hexB) {
  const a = BigInt(`0x${hexA}`);
  const b = BigInt(`0x${hexB}`);
  const x = a ^ b;

  if (x === 0n) return DHT_SIZE;

  const bits = x.toString(2).padStart(DHT_SIZE, "0");
  return bits.indexOf("1");
}

function parseBitPacket(packet, offset, length) {
  let number = 0;
  for (let i = 0; i < length; i++) {
    const bytePosition = Math.floor((offset + i) / 8);
    const bitPosition = 7 - ((offset + i) % 8);
    const bit = (packet[bytePosition] >> bitPosition) & 1;
    number = (number << 1) | bit;
  }
  return number;
}

function bytesToString(array) {
  let result = "";
  for (let i = 0; i < array.length; ++i) {
    result += String.fromCharCode(array[i]);
  }
  return result;
}

async function sendPeerMessage(targetPeer, message, expectReply = false) {
  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    const chunks = [];
    let settled = false;

    const settle = (value) => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };

    socket.on("data", (chunk) => chunks.push(chunk));
    socket.on("error", () => settle(null));

    socket.on("close", () => {
      if (!expectReply || chunks.length === 0) {
        settle(null);
        return;
      }

      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        settle(parsed);
      } catch (_err) {
        settle(null);
      }
    });

    socket.connect(Number(targetPeer.peerPort), targetPeer.ip, () => {
      socket.write(JSON.stringify(message));
      socket.end();
    });
  });
}

function randomPort(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}
