package app.pillion.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.pillion.R
import app.pillion.data.Order
import app.pillion.ui.components.PillionCard
import app.pillion.ui.components.Tag
import app.pillion.ui.theme.Pillion

@Composable
internal fun DeliveryQueueCard(
    orders: List<Order>,
    demoPending: Boolean,
    active: Order,
    addDelivery: () -> Unit,
    selectDelivery: (String) -> Unit,
    moveDelivery: (String, Int) -> Unit,
    removeDelivery: (String) -> Unit,
) {
    var expanded by rememberSaveable { mutableStateOf(false) }
    var editing by rememberSaveable { mutableStateOf(false) }
    val colors = Pillion.colors
    PillionCard {
        Row(
            Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Column(Modifier.weight(1f)) {
                Text(stringResource(R.string.queue_title), style = MaterialTheme.typography.titleMedium, color = colors.ink)
                val pending = orders.size + if (demoPending) 1 else 0
                Text(
                    pluralStringResource(R.plurals.queue_pending_count, pending, pending),
                    style = MaterialTheme.typography.bodyMedium,
                    color = colors.inkSecondary,
                )
            }
            TextButton(onClick = {
                expanded = !expanded
                if (!expanded) editing = false
            }) {
                Text(stringResource(if (expanded) R.string.queue_hide else R.string.queue_open))
            }
        }
        if (expanded) {
            if (demoPending) Text(stringResource(R.string.queue_demo_item), color = colors.ink)
            if (orders.isNotEmpty()) {
                Row(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    TextButton(onClick = addDelivery) { Text(stringResource(R.string.queue_add_delivery)) }
                    TextButton(onClick = { editing = !editing }) {
                        Text(stringResource(if (editing) R.string.done else R.string.queue_edit))
                    }
                }
            }
            orders.forEachIndexed { index, order ->
                val isCurrent = order.queueId == active.queueId
                val moveUpDesc = stringResource(R.string.move_up_description, order.customerName)
                val moveDownDesc = stringResource(R.string.move_down_description, order.customerName)
                val removeDesc = stringResource(R.string.remove_description, order.customerName)
                Column(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .clickable(enabled = !isCurrent, role = Role.Button) { selectDelivery(order.queueId) }
                        .padding(vertical = 6.dp, horizontal = 4.dp),
                ) {
                    Row(
                        Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Column(Modifier.weight(1f)) {
                            Text(
                                (index + 1).toString() + ". " + order.customerName,
                                style = MaterialTheme.typography.titleSmall,
                                color = colors.ink,
                            )
                            Text(order.dropArea.ifBlank { order.dropAddress }, color = colors.inkSecondary)
                        }
                        if (isCurrent) Tag(stringResource(R.string.queue_current))
                    }
                    if (editing) {
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                            TextButton(
                                enabled = index > 0,
                                onClick = { moveDelivery(order.queueId, -1) },
                                modifier = Modifier.semantics { contentDescription = moveUpDesc },
                            ) { Text(stringResource(R.string.queue_move_up)) }
                            TextButton(
                                enabled = index < orders.lastIndex,
                                onClick = { moveDelivery(order.queueId, 1) },
                                modifier = Modifier.semantics { contentDescription = moveDownDesc },
                            ) { Text(stringResource(R.string.queue_move_down)) }
                            TextButton(
                                onClick = { removeDelivery(order.queueId) },
                                modifier = Modifier.semantics { contentDescription = removeDesc },
                            ) { Text(stringResource(R.string.queue_remove)) }
                        }
                    }
                }
            }
            if (orders.isEmpty()) TextButton(onClick = addDelivery) { Text(stringResource(R.string.queue_add_delivery)) }
        }
    }
}
