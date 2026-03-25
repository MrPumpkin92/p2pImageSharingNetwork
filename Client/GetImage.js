let net = require("net");
let fs = require("fs");
let open = require("open");
let ITPpacket = require("./ITPRequest"),
  singleton = require("./Singleton");

// call as: node GetImage -s <serverIP>:<port> -q <image name.ext> -v <version>
let hostserverIPandPort = process.argv[3].split(":");
let imageName = process.argv[5];
let ITPVersion = process.argv[7];
let shouldOpen = process.argv.includes("--open");

let PORT = Number(hostserverIPandPort[1]);
let HOST = hostserverIPandPort[0];

singleton.init();
ITPpacket.init(ITPVersion, imageName, singleton.getTimestamp());

let client = new net.Socket();
client.connect(PORT, HOST, function () {
  console.log("Connected to ImageDB server on: " + HOST + ":" + PORT);
  client.write(ITPpacket.getBytePacket());
});

let responseName = {
  0: "Query",
  1: "Found",
  2: "Not found",
  3: "Busy",
  5: "Forward to Client",
  6: "Forward to Originator",
};

const chunks = [];
client.on("data", (chunk) => {
  chunks.push(chunk);
});

client.on("end", () => {
  const responsePacket = Buffer.concat(chunks);
  if (responsePacket.length < 8) {
    console.log("Invalid response packet.");
    return;
  }

  let header = responsePacket.slice(0, 8);
  let payload = responsePacket.slice(8);

  let version = parseBitPacket(header, 0, 5);
  let responseType = parseBitPacket(header, 5, 3);
  let sequence = parseBitPacket(header, 8, 24);
  let lastFlag = parseBitPacket(header, 32, 1);
  let payloadSize = parseBitPacket(header, 33, 31);

  console.log("\nMTP packet header received:");
  printPacketBit(header);

  console.log("\nServer sent:");
  console.log("    --MTP version = " + version);
  console.log("    --Response Type = " + (responseName[responseType] || responseType));
  console.log("    --Sequence Number = " + sequence);
  console.log("    --Last Packet Flag = " + lastFlag);
  console.log("    --Payload Size = " + payloadSize);

  if (payload.length > 0) {
    fs.writeFileSync(imageName, payload);
    console.log("\nImage saved as " + imageName);
    if (shouldOpen) {
      (async () => {
        await open(imageName, { wait: true });
        process.exit(0);
      })();
    }
  } else {
    console.log("No image payload was returned.");
  }
});

client.on("close", function () {
  console.log("Connection closed");
});

// return integer value of the extracted bits fragment
function parseBitPacket(packet, offset, length) {
  let number = 0;
  for (var i = 0; i < length; i++) {
    // let us get the actual byte position of the offset
    let bytePosition = Math.floor((offset + i) / 8);
    let bitPosition = 7 - ((offset + i) % 8);
    let bit = (packet[bytePosition] >> bitPosition) % 2;
    number = (number << 1) | bit;
  }
  return number;
}

// Prints the entire packet in bits format
function printPacketBit(packet) {
  var bitString = "";

  for (var i = 0; i < packet.length; i++) {
    // To add leading zeros
    var b = "00000000" + packet[i].toString(2);
    // To print 4 bytes per line
    if (i > 0 && i % 4 == 0) bitString += "\n";
    bitString += " " + b.substr(b.length - 8);
  }
  console.log(bitString);
}
function bytes2string(array) {
  var result = "";
  for (var i = 0; i < array.length; ++i) {
    result += String.fromCharCode(array[i]);
  }
  return result;
}

