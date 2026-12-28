use framework "Foundation"
use scripting additions

on run
	try
		set theWords to (current application's NSProcessInfo's processInfo()'s arguments()) as list
		if (count of theWords) is 3 then
			display notification ((item 3 of theWords) as text) with title ((item 2 of theWords) as text)
			delay 2
		end if
	end try
end run
