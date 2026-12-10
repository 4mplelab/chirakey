// Connection bookkeeping contains no CoreBluetooth objects and is deterministic to test.
use super::internal::{CoreBluetoothReply,CoreBluetoothReplyStateShared};
use objc2_core_bluetooth::CBPeripheralState;

#[derive(Debug,PartialEq,Eq)]
pub(super) enum DisconnectAction { Released, Cancel, Wait }
pub(super) fn disconnect_action(state:Option<CBPeripheralState>,pending:bool)->Result<DisconnectAction,&'static str>{
    match state {
        None|Some(CBPeripheralState::Disconnected)=>Ok(DisconnectAction::Released),
        Some(CBPeripheralState::Connecting|CBPeripheralState::Connected)=>Ok(if pending{DisconnectAction::Wait}else{DisconnectAction::Cancel}),
        Some(CBPeripheralState::Disconnecting)=>Ok(DisconnectAction::Wait),
        _=>Err("Unknown native connection state"),
    }
}
pub(super) fn terminal_callback(state:Option<CBPeripheralState>)->bool {
    // An old queued callback must not tear down a newly started connection.
    matches!(state,None|Some(CBPeripheralState::Disconnected))
}
pub(super) fn register_disconnect(queue:&mut Vec<CoreBluetoothReplyStateShared>,future:CoreBluetoothReplyStateShared){
    // A failed callback must not grow the queue forever as timed-out callers retry.
    if queue.len()>=16 {queue.remove(0).lock().unwrap().set_reply(CoreBluetoothReply::Err("Cancellation still pending".into()));}
    queue.push(future);
}
pub(super) fn complete_disconnected(connect:&mut Option<CoreBluetoothReplyStateShared>,disconnect:&mut Vec<CoreBluetoothReplyStateShared>){
    for future in disconnect.drain(..){future.lock().unwrap().set_reply(CoreBluetoothReply::Ok);}
    if let Some(future)=connect.take(){future.lock().unwrap().set_reply(CoreBluetoothReply::Err("Device disconnected".into()));}
}
#[cfg(test)]
mod tests {
    use super::*;
    use super::super::internal::CoreBluetoothReplyFuture;
    use futures::FutureExt;
    #[test]
    fn stale_and_missing_handles_release_but_pending_and_live_links_are_cancelled(){
        assert_eq!(disconnect_action(None,true),Ok(DisconnectAction::Released));
        assert_eq!(disconnect_action(Some(CBPeripheralState::Disconnected),true),Ok(DisconnectAction::Released));
        assert_eq!(disconnect_action(Some(CBPeripheralState::Connecting),false),Ok(DisconnectAction::Cancel));
        assert_eq!(disconnect_action(Some(CBPeripheralState::Connected),false),Ok(DisconnectAction::Cancel));
        assert_eq!(disconnect_action(Some(CBPeripheralState::Connecting),true),Ok(DisconnectAction::Wait));
        assert_eq!(disconnect_action(Some(CBPeripheralState::Disconnecting),false),Ok(DisconnectAction::Wait));
        assert!(disconnect_action(Some(CBPeripheralState(999)),false).is_err());
        assert!(terminal_callback(None));assert!(terminal_callback(Some(CBPeripheralState::Disconnected)));
        for state in [CBPeripheralState::Connected,CBPeripheralState::Connecting,CBPeripheralState::Disconnecting] {assert!(!terminal_callback(Some(state)));}

    }
    #[test]
    fn terminal_failure_completes_all_cancel_waiters_and_a_pending_connect_only_once(){
        let connect=CoreBluetoothReplyFuture::default();let mut opening=Some(connect.get_state_clone());
        let a=CoreBluetoothReplyFuture::default();let b=CoreBluetoothReplyFuture::default();let mut queue=vec![];
        register_disconnect(&mut queue,a.get_state_clone());register_disconnect(&mut queue,b.get_state_clone());
        complete_disconnected(&mut opening,&mut queue);complete_disconnected(&mut opening,&mut queue);
        assert!(matches!(connect.now_or_never(),Some(CoreBluetoothReply::Err(_))));
        assert!(matches!(a.now_or_never(),Some(CoreBluetoothReply::Ok)));assert!(matches!(b.now_or_never(),Some(CoreBluetoothReply::Ok)));
        assert!(queue.is_empty());assert!(opening.is_none());
    }
    #[test]
    fn repeated_timeouts_do_not_overwrite_or_leak_waiters(){
        let futures=(0..20).map(|_|CoreBluetoothReplyFuture::default()).collect::<Vec<_>>();let mut queue=vec![];
        for future in &futures {register_disconnect(&mut queue,future.get_state_clone());}
        assert_eq!(queue.len(),16);let mut opening=None;complete_disconnected(&mut opening,&mut queue);
        for (i,future) in futures.into_iter().enumerate(){let result=future.now_or_never();assert!(if i<4 {matches!(result,Some(CoreBluetoothReply::Err(_)))}else{matches!(result,Some(CoreBluetoothReply::Ok))});}
    }
}
