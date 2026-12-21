#!/bin/sh
# Found the first hood on HoodimusKeys from the deployer wallet, then write its first post.
# Run it in your own macOS Terminal app. cast asks for the keystore password itself;
# the private key never leaves ~/.foundry/keystores/deployer and is never printed.
#
#   sh scripts/first-hood.sh                       # founds "Hoodimus Builders Club"
#   sh scripts/first-hood.sh "Another Name"        # 2 to 32 characters
set -eu

RPC=https://robinhood.drpc.org
KEYS=0xE5dA78E63F5b1b4E6B1a54A83ac7D3A45354289b
ACCOUNT=deployer
NAME=${1:-Hoodimus Builders Club}
POST=${2:-Hood #1 is open on Robinhood Chain. Pledge a Uniswap position to take a seat: hoodimus.finance}

FROM=$(cast wallet address --account "$ACCOUNT")
echo "Wallet    $FROM"
echo "Balance   $(cast balance "$FROM" --ether --rpc-url "$RPC") ETH"
echo "Hood      $NAME"

# Dry run first: nothing is sent if the chain says it would fail.
ID=$(cast call "$KEYS" "foundHood(string)(uint256)" "$NAME" --from "$FROM" --rpc-url "$RPC")
echo "Dry run   ok, this becomes hood #$ID"
printf "Send it? [y/N] "; read -r yes; [ "$yes" = y ] || { echo "Nothing sent."; exit 0; }

cast send "$KEYS" "foundHood(string)" "$NAME" --account "$ACCOUNT" --rpc-url "$RPC"
echo "Founded   hood #$ID: https://robinhoodchain.blockscout.com/address/$KEYS"

printf "Write the first post now? \"%s\" [y/N] " "$POST"; read -r yes; [ "$yes" = y ] || exit 0
cast send "$KEYS" "post(uint256,string)" "$ID" "$POST" --account "$ACCOUNT" --rpc-url "$RPC"
echo "Posted. Open https://hoodimus.finance/#hoods"
