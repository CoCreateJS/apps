// Select a single contact through Android's system picker.
export function selectContactAST() {
	return {
		intent: { "$android.content.Intent": ["android.intent.action.PICK"] },
		"$intent.setType": ["vnd.android.cursor.dir/contact"],
		result: { "$activity.launchForResult": ["$intent"] },
		$return: { "$activity.selectedContactNames": ["$result"] }
	};
}
