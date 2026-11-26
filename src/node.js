import { getClient, getDefaultPropfind, getRootPath, resultToNode } from '@nextcloud/files/dav'

const client = getClient()
/** Files' node for `path` (relative to the user's home), as the sidebar takes it. */
export async function nodeFor(path) {
	const { data } = await client.stat(`${getRootPath()}${path}`, { details: true, data: getDefaultPropfind() })
	return resultToNode(data)
}
