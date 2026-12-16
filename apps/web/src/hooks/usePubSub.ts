// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History

import { Types } from 'ably';

import { ablyClient } from 'lib/ablyClient';
import { buildID, SubEvents } from 'lib/ably';

const ably = ablyClient();

// Ably error code: operation not permitted with the token's capability.
const CAPABILITY_DENIED = 40160;

export type SubPubChannel = {
  id: string,
  topic: string,
  event: string,
  channel: Types.RealtimeChannelPromise
};

const subscriptionMap = new Map<string, SubPubChannel>();

export const usePubSub = () => {
  ably.connection.once('connected').then(() => console.debug('Connected to Ably!'));
  
    
  async function subscribe(topic: string, callback: (msg:any) => any, event?: SubEvents) {
    //Check we are not already subscribed on this topic & filter
    const id = buildID(topic, event);
    const match = subscriptionMap.get(id);
    if (match) { //Already subscribed to this topic and event, unsubscribe
      subscriptionMap.delete(id);
      match.channel.unsubscribe(event);
    }
    const channel = ably.channels.get(topic);
    const newSub: SubPubChannel = { id, topic, event, channel };
    subscriptionMap.set(id, newSub);
    // A replacement can share the same channel and event during recovery.
    const isCurrent = () => subscriptionMap.get(id) === newSub;
    const standardCallback = (message) => {
      console.debug(`Received a message in realtime on topic ${id}`);
      callback(message);
    };
    const attach = () => (event
      ? channel.subscribe(event, standardCallback) //Filter on client-side
      : channel.subscribe(standardCallback)); //Subscribe to all
    // Token capabilities are scoped per user at mint time
    // (/api/realtime/token). A topic joined after that (new DM or
    // community) is denied with 40160 and the channel goes to `failed`.
    // In ably 1.2 subscribe() on a failed channel rejects without trying,
    // so re-authorize once, explicitly re-attach, then subscribe again.
    const reauthorizeAndAttach = async () => {
      if (!isCurrent()) return;
      if (event) channel.unsubscribe(event, standardCallback);
      else channel.unsubscribe(standardCallback);
      await ably.auth.authorize();
      if (!isCurrent()) return;
      await channel.attach(); // attach() is allowed from `failed`
      if (isCurrent()) await attach();
    };
    const recover = async () => {
      try {
        await reauthorizeAndAttach();
      } catch (retryErr) {
        console.error(`Ably subscribe not permitted on ${id}`, retryErr);
      }
    };
    if (channel.state === 'failed') {
      // Left over from an earlier denied attempt on this topic.
      recover();
    } else {
      attach().catch((err: Types.ErrorInfo) => {
        if (err?.code !== CAPABILITY_DENIED && channel.state !== 'failed') {
          console.error(`Ably subscribe failed on ${id}`, err);
          return;
        }
        recover();
      });
    }
    return newSub;
  }

  async function unsubscribe(topic: string, event?: SubEvents) {
    const id = buildID(topic, event);
    const match = subscriptionMap.get(id);
    if (match) { //Already subscribed to this topic and event, unsubscribe
      subscriptionMap.delete(id);
      match.channel.unsubscribe(event);
    }
  }

  async function publish(topic: string, message: any, event?: SubEvents ) {
    const id = buildID(topic, event);
    //Get existing or get new
    const channel = subscriptionMap.get(id)?.channel || ably.channels.get(topic);
    if (channel) { //Already subscribed to this topic and event, unsubscribe
      try {
        if (event) {
          channel.publish(event, message);
        } else {
          channel.publish(message);
        }
      } catch (error) {
        console.error(`failed to publish event on ${id}\n${error}`);
      }
    } else {
      console.error(`failed to publish event on ${id}`);
    }
  }

  function isSubscribed(topic: string, event?: SubEvents): boolean {
    const id = buildID(topic, event);
    return subscriptionMap.get(id) ? true : false;
  }
  

  return {
    subscribe,
    unsubscribe,
    publish,

    isSubscribed,
  };

}; 
export default usePubSub;
