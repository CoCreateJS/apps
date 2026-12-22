// Select a single contact through Android's system picker.
export function selectContactAST() {
	return {
		intent: { "$android.content.Intent": ["android.intent.action.PICK"] },
		"$intent.setType": ["vnd.android.cursor.dir/contact"],
		result: { "$activity.launchForResult": ["$intent"] },
		data: { "$result.data": [] },
		optional: { "$java.util.Optional.ofNullable": ["$data"] },
		uri: {
			"$optional.map": [{
				$function: {
					params: ["intent"],
					body: { "$intent.getDataString": [] }
				}
			}]
		},
		$return: {
			resultCode: { "$result.resultCode": [] },
			uri: { "$uri.orElse": [null] }
		}
	};
}
