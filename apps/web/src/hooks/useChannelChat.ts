// Realtime subscription for the active community channel's chat. Mirrors
// useChat (DMs) but for community channels — subscribes to the Ably
// topic the message-create route publishes to and dispatches the new
// message into the community slice.
//
// Server side: pages/api/messages/[id].ts publishes on POST.
// Client side: this hook is called by the active channel chat view.

import { useEffect } from 'react';
import { useSelector } from 'react-redux';

import ApiClient from 'lib/apiClient';
import { usersActions } from 'store/usersSlice';
import { buildChannelTopic, SubEvents } from 'lib/ably';
import { selectCurrentChannel, selectCurrentCommunity } from 'store/community/selectors';
import { communityActions } from 'store/community/slice';
import { useAppDispatch } from 'store/store';

import { usePubSub } from './usePubSub';

export default function useChannelChat() {
  const channel = useSelector(selectCurrentChannel);
  const community = useSelector(selectCurrentCommunity);
  const dispatch = useAppDispatch();
  const { subscribe, unsubscribe } = usePubSub();

  useEffect(() => {
    if (!channel?.uuid || !community?.uuid) return;
    const topic = buildChannelTopic(channel.uuid);
    // Tokens can outlive membership. Only the authorized HTTP response contains text.
    let active = true;
    void subscribe(topic, async () => {
      try {
        const { data } = await ApiClient.Messages.paginate(BigInt(channel.id));
        if (!active || !data.length) return;
        dispatch(usersActions.upsertUsers(data.map(message => message.author)));
        for (const message of data) {
          dispatch(communityActions.appendChannelMessage({
            ...message, community: { uuid: community.uuid }, channel: { uuid: channel.uuid },
          }));
        }
      } catch {
        // Access may have been revoked.
      }
    }, SubEvents.MESSAGE);
    return () => {
      active = false;
      void unsubscribe(topic, SubEvents.MESSAGE);
    };
  }, [channel?.uuid, community?.uuid]);
}
