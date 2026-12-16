import { ActionSheetIOS, Alert, Platform } from 'react-native';

/** Overflow menu for the author's own post (web NewPost: "Edit post" / "Delete post"). */
export function showOwnPostMenu({ onEdit, onDelete }: { onEdit: () => void; onDelete: () => void }) {
  if (Platform.OS === 'ios') {
    ActionSheetIOS.showActionSheetWithOptions(
      { options: ['Edit post', 'Delete post', 'Cancel'], destructiveButtonIndex: 1, cancelButtonIndex: 2, userInterfaceStyle: 'dark' },
      (index) => { if (index === 0) onEdit(); else if (index === 1) onDelete(); },
    );
    return;
  }
  Alert.alert('Post options', undefined, [
    { text: 'Edit post', onPress: onEdit },
    { text: 'Delete post', style: 'destructive', onPress: onDelete },
    { text: 'Cancel', style: 'cancel' },
  ]);
}
