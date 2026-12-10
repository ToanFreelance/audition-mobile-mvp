// Loopback fixture mailbox only. Use a private, test-run-specific directory.
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, renameSync, rmSync, watch, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";

export function fixtureFile(mailbox, email) {
  return mailbox + "." + createHash("sha256").update(email).digest("hex");
}

export function publishFixture(mailbox, receipt) {
  const target = fixtureFile(mailbox,receipt.email);
  const temporary = target + "." + randomUUID() + ".tmp";
  try {
    writeFileSync(temporary,JSON.stringify(receipt),{mode:0o600,flag:"wx"});
    renameSync(temporary,target);
  } finally {
    rmSync(temporary,{force:true});
  }
}

export function waitForFixture(mailbox, email, timeoutMs=5000) {
  const target = fixtureFile(mailbox,email);
  return new Promise((resolve,reject)=>{
    let observer, deadline, settled=false;
    const finish=(err, receipt)=>{
      if(settled) return;
      settled=true;
      observer?.close();
      clearTimeout(deadline);
      if(err) reject(err);
      else resolve(receipt);
    };
    const read=()=>{
      try {
        const receipt=JSON.parse(readFileSync(target,"utf8"));
        if(receipt?.email === email && typeof receipt.code === "string" && typeof receipt.wrong === "string") {
          finish(null,receipt);
        }
      } catch(err) {
        if(err.code !== "ENOENT") finish(err);
      }
    };
    try {
      // Listen before the initial read, which also handles a callback that already ran.
      observer=watch(dirname(target),(_event,name)=>{
        if(name === null || name === basename(target)) read();
      });
      observer.on("error",finish);
      deadline=setTimeout(()=>finish(new Error("Recovery fixture did not become ready")),timeoutMs);
      read();
    } catch(err) {
      finish(err);
    }
  });
}
